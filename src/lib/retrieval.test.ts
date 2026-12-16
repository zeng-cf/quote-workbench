import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { parseLocally } from "./ai";
import type { Product } from "./contracts";
import { skuAccuracy } from "./eval-metrics";
import { shortlistSku } from "./retrieval-ranking";

test("SKU 命中率按行比较，漏行、多行、未匹配均计错", () => {
  assert.equal(skuAccuracy(["A", "B"], ["A", null]), 5000);
  assert.equal(skuAccuracy(["A", "B"], ["A"]), 5000);
  assert.equal(skuAccuracy(["A"], ["A", "B", "C"]), 3333);
  assert.equal(skuAccuracy(["A", "B"], ["B", "A"]), 0);
});

test("RRF 去重且保持前五顺序；不同品类和风险层不能替换默认推荐", () => {
  const [spec] = parseLocally("断路器 230V 16A ×2");
  const catalog = Array.from({ length: 7 }, (_, index): Product => ({ id: `sku-${index}`, skuCode: `SKU-${index}`,
    name: "样例", category: index === 6 ? "接触器" : "断路器", ratedVoltage: 230,
    ratedCurrent: index === 5 ? 32 : 16, protectionLevel: "IP20", certifications: [], baseCost: 100, standardPrice: 200 }));
  const choice = shortlistSku(spec, catalog, ["sku-6", "sku-5", "sku-3", "sku-3", "sku-4", "sku-1", "sku-0", "sku-2"]);
  assert.deepEqual(choice.candidateSkuIds, ["sku-5", "sku-3", "sku-4", "sku-1", "sku-0"]);
  assert.equal(choice.product?.id, "sku-3");
  assert.equal(shortlistSku(spec, catalog, ["sku-5"]).product?.id, "sku-0");
});

const hybridUrl = process.env.QUOTE_HYBRID_TEST_DATABASE_URL;
test("PG 混合检索与真实评测路由：同品类 Top-5、别名跳过、持证双组写入且基线不冒充 LLM", { skip: !hybridUrl }, async (context) => {
  assert.match(new URL(hybridUrl!).pathname, /_test$/);
  const previous = process.env;
  let modelCalls = 0;
  const prompts: { untrustedInquiry: string; matching?: { top5: { skuCode: string; baseCost?: number }[] }[] }[] = [];
  const mock = createServer(async (request, response) => {
    modelCalls += 1;
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString());
    const user = payload.messages.find(({ role }: { role: string }) => role === "user");
    const prompt = JSON.parse(user.content);
    prompts.push(prompt);
    const items = parseLocally(prompt.untrustedInquiry).map((item) => {
      const missingFields = item.voltage === null ? ["voltage"] : [];
      return { ...item, needsConfirmation: !!missingFields.length, missingFields, skuCode: null,
        confirmationQuestion: missingFields.length ? "请确认本次需要的额定电压是多少？" : null };
    });
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ id: "test", created: 1, model: "test-model", choices: [{ index: 0,
      finish_reason: "stop", message: { role: "assistant", content: JSON.stringify({ items }) } }] }));
  });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  const address = mock.address();
  assert.ok(address && typeof address !== "string");
  process.env = { ...previous, DATABASE_URL: hybridUrl, DEMO_PASSCODE: "test-only", AI_PROVIDER: "openai", OPENAI_API_KEY: "test-placeholder",
    OPENAI_BASE_URL: `http://127.0.0.1:${address.port}/v1`, OPENAI_MODEL: "test-model" };
  const { db } = await import("../db");
  context.after(async () => { process.env = previous; mock.closeAllConnections(); mock.close(); await db.$client.end(); });
  const [{ recallSkuCandidates }, { listProducts, createQuote }, { POST }, { evalBenchmarks }, { POST: parse }] = await Promise.all([
    import("./hybrid-retrieval"), import("./quote-service"), import("../app/api/eval/run/route"), import("../db/schema"), import("../app/api/quote/parse/route"),
  ]);
  const spec = parseLocally("三极断路器 ＤＥＭＯ－ＣＢ－０３２ 400V 32A 2只")[0];
  const ranked = await recallSkuCandidates([spec, spec, { ...spec, category: null }], new Set([1]), true);
  const catalog = new Map((await listProducts()).map((product) => [product.id, product]));
  assert.equal(ranked.size, 1);
  const hits = ranked.get(0)!;
  assert.equal(catalog.get(hits[0])?.skuCode, "DEMO-CB-032");
  assert.ok(hits.length <= 5 && hits.every((id) => catalog.get(id)?.category === spec.category));
  const matched = await createQuote("未命中时注入候选", spec.raw, true);
  assert.equal(modelCalls, 1);
  assert.equal(prompts[0].untrustedInquiry, spec.raw);
  assert.deepEqual(prompts[0].matching?.[0].top5.map(({ skuCode }) => skuCode), hits.map((id) => catalog.get(id)?.skuCode));
  assert.ok(prompts[0].matching?.[0].top5.every((candidate) => !("baseCost" in candidate)));
  assert.deepEqual(matched.lines[0].candidateSkuIds, hits);
  Object.assign(process.env, { AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: "test-placeholder", DEEPSEEK_BASE_URL: process.env.OPENAI_BASE_URL,
    DEEPSEEK_GUEST_ENABLED: "true", DEEPSEEK_GUEST_DAILY_CALLS: "0" });
  const cutOff = await parse(new Request("http://localhost/api/quote/parse", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "额度熔断", text: spec.raw }) }));
  assert.equal(cutOff.status, 201);
  const local = await cutOff.json();
  assert.match(local.notice, /额度已达上限/);
  assert.equal(local.mode, "本地规则演示");
  assert.deepEqual(local.lines[0].candidateSkuIds, []);
  assert.equal(modelCalls, 1);
  const explicit = await parse(new Request("http://localhost/api/quote/parse", { method: "POST", headers: { "content-type": "application/json", "x-demo-passcode": "test-only" },
    body: JSON.stringify({ title: "主动降级", text: spec.raw, engine: "local" }) }));
  assert.equal(explicit.status, 201);
  assert.match((await explicit.json()).notice, /已选择纯本地规则/);
  assert.equal(modelCalls, 1);
  process.env.AI_PROVIDER = "openai";
  const pending = await createQuote("缺少电压", "断路器 63A IP20 CCC 4只", true);
  assert.equal(pending.lines.length, 1);
  assert.equal(pending.lines[0].needsConfirmation, true);
  assert.deepEqual(pending.lines[0].missingFields, ["voltage"]);
  assert.equal(pending.lines[0].skuId, null);
  assert.equal(pending.lines[0].unitPrice, null);
  assert.equal(pending.history.length, 0);
  modelCalls = 0;
  const run = (compare: boolean, passcode?: string) => POST(new Request("http://localhost/api/eval/run", { method: "POST",
    headers: { "Content-Type": "application/json", ...(passcode ? { "x-demo-passcode": passcode } : {}) }, body: JSON.stringify({ compare }) }));
  assert.equal((await run(true, "wrong")).status, 403);
  const baseline = await run(false);
  assert.equal(baseline.status, 200);
  assert.deepEqual(await baseline.json(), { compare: false, count: 34, baselineFailures: 0, hybridFailures: null });
  assert.equal(modelCalls, 0);
  const comparison = await run(true, "test-only");
  assert.equal(comparison.status, 200);
  assert.deepEqual(await comparison.json(), { compare: true, count: 34, baselineFailures: 0, hybridFailures: 0 });
  assert.equal(modelCalls, 34);
  const rows = await db.select().from(evalBenchmarks);
  assert.equal(rows.length, 34);
  assert.equal(rows.filter((row) => row.expectedNeedsConfirmation).length, 8);
  for (const row of rows) {
    assert.equal(row.baselineResult?.lines?.length, row.expectedItems.length);
    assert.equal(row.hybridResult?.lines?.length, row.expectedItems.length);
    assert.ok(row.baselineResult?.lines?.every((line) => !line.needsConfirmation && line.origin === "baseline"));
    if (row.expectedNeedsConfirmation) {
      const decision = row.hybridResult?.lines?.[0];
      assert.equal(decision?.needsConfirmation, true);
      assert.equal(decision?.skuCode, null);
      assert.deepEqual(decision?.missingFields, ["voltage"]);
      assert.equal(decision?.confirmationQuestion, "请确认本次需要的额定电压是多少？");
    }
    assert.equal(row.baselineResult?.batchId, row.hybridResult?.batchId);
    assert.equal(row.hybridResult?.mode, "AI · test-model");
    assert.equal(typeof row.hybridResult?.skuAccuracy, "number");
  }
});
