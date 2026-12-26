import assert from "node:assert/strict";
import { test } from "node:test";
import { extractSpecs, extractionMode, parseLocally, verifyModelAccess } from "./ai";
import { type ExtractedItem, type Product } from "./contracts";
import { demoText } from "./demo";
import { audit, candidates, fieldAccuracy, marginBps, parseCents, productRisks, similarity } from "./rules";

const spec: ExtractedItem = { raw: "断路器 400V 32A IP55 CE 2台", category: "断路器", voltage: 400, current: 32, protection: "IP55", certifications: ["CE"], quantity: 2 };
const product: Product = { id: "fixture", skuCode: "FIXTURE", name: "测试断路器", category: "断路器", ratedVoltage: 400, ratedCurrent: 32, protectionLevel: "IP65", certifications: ["CE", "CCC"], baseCost: 8500, standardPrice: 10000 };

test("金额转整数分；整 15% 可通过，四舍五入成 15% 的未达红线价格仍预警", () => {
  assert.equal(parseCents("0.29"), 29);
  for (const invalid of ["", "1.001", "1e2", "-1", "1000000.01"]) assert.equal(parseCents(invalid), null);
  const costlier = { ...product, baseCost: 85000 };
  assert.equal(marginBps(99999, costlier.baseCost), 1500);
  const line = { id: "line", spec, quantity: 2, skuId: product.id, unitPrice: 100000 };
  assert.deepEqual(audit(line, costlier), []);
  assert.deepEqual(audit({ ...line, unitPrice: 99999 }, costlier).map((flag) => flag.code), ["margin"]);
  assert.equal(marginBps(0, product.baseCost), null);
});

test("认证、电流和 IP 硬约束同时触发；先推无预警同品类 SKU", () => {
  const invalid = { ...product, id: "invalid", ratedCurrent: 40, protectionLevel: "IP68", certifications: ["CCC"] };
  assert.deepEqual(productRisks(spec, invalid).map((flag) => flag.code), ["current", "protection", "certification"]);
  assert.deepEqual(candidates(spec, [invalid, { ...product, id: "other", category: "接触器" }, product]).map(({ id }) => id), ["fixture", "invalid"]);
});

test("字段准确率惩罚漏行和多行；认证顺序不影响得分", () => {
  assert.equal(fieldAccuracy([spec], [spec, spec]), 5000);
  assert.equal(fieldAccuracy([spec], []), 0);
  assert.equal(fieldAccuracy([{ ...spec, certifications: ["CE", "CCC"] }], [{ ...spec, certifications: ["CCC", "CE"] }]), 10000);
  assert.equal(similarity([spec], [spec]), 100);
  assert.equal(similarity([spec], [{ ...spec, category: "变频器" }]), 0);
});

test("演示原文拆为四行；全角字符和带单位小数可抽取", () => {
  assert.deepEqual(parseLocally(demoText).map(({ quantity }) => quantity), [12, 8, 3, 20]);
  const [parsed] = parseLocally("电源模块 ２４Ｖ／２．５Ａ　ＩＰ２０　ＵＬ × ５台");
  assert.equal(parsed.current, 2.5);
  assert.deepEqual(parsed.certifications, ["UL"]);
  assert.equal(parseLocally("接触器 380V 或 220V 25A")[0].voltage, null);
  assert.equal(parseLocally("变频器 380V 6A IPX4 CE 2台")[0].quantity, 2);
});

test("超过 50 条明细时本地解析抛出明确的超限提示", async () => {
  const overLimit = Array.from({ length: 51 }, (_, index) => `断路器 400V 32A IP20 CE ${index + 1}台`).join("\n");
  await assert.rejects(extractSpecs(overLimit, false), /51 条.*50 条上限/);
});

test("负数量在本地解析时明确报错拦截", async () => {
  await assert.rejects(extractSpecs("断路器 230V 16A CCC -10只", false), /负数数量/);
});

test("AI SDK 走兼容 Chat JSON 模式；有证据的结构被接受，无证据电流被拒绝", async (context) => {
  const config = { OPENAI_API_KEY: "synthetic-key", OPENAI_BASE_URL: "https://example.test/v1", OPENAI_MODEL: "synthetic-model", DEMO_PASSCODE: "synthetic-passcode" };
  const saved = new Map(Object.keys(config).map((key) => [key, process.env[key]]));
  Object.assign(process.env, config);
  context.after(() => { for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  let current = 32;
  let observed: unknown;
  const fetchMock = context.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    assert.equal(url, "https://example.test/v1/chat/completions");
    observed = JSON.parse(String(init?.body)).response_format;
    return Response.json({ id: "test", object: "chat.completion", created: 1, model: "synthetic-model", choices: [{ index: 0,
      message: { role: "assistant", content: JSON.stringify({ items: [{ ...spec, current }] }) }, finish_reason: "stop" }] });
  });
  const access = (passcode?: string) => verifyModelAccess(new Request("http://localhost", {
    headers: passcode === undefined ? undefined : { "x-demo-passcode": passcode },
  })).allowExternalModel;
  for (const passcode of [undefined, "", "wrong-passcode"]) {
    assert.equal(access(passcode), false);
    assert.equal(extractionMode(access(passcode)), "本地规则演示");
    assert.equal((await extractSpecs(demoText, access(passcode))).length, 4);
  }
  delete process.env.DEMO_PASSCODE;
  assert.equal(access(config.DEMO_PASSCODE), false);
  assert.equal((await extractSpecs(demoText, access(config.DEMO_PASSCODE))).length, 4);
  process.env.DEMO_PASSCODE = config.DEMO_PASSCODE;
  const allowed = access(config.DEMO_PASSCODE);
  assert.equal(allowed, true);
  delete process.env.OPENAI_API_KEY;
  assert.equal(extractionMode(allowed), "本地规则演示");
  assert.equal((await extractSpecs(demoText, allowed)).length, 4);
  process.env.OPENAI_API_KEY = config.OPENAI_API_KEY;
  assert.equal(extractionMode(), "本地规则演示");
  assert.equal((await extractSpecs(demoText)).length, 4);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(extractionMode(allowed), "AI · synthetic-model");
  assert.deepEqual(await extractSpecs(spec.raw, allowed), [spec]);
  assert.deepEqual(observed, { type: "json_object" });
  current = 99;
  await assert.rejects(extractSpecs(spec.raw, allowed), /没有明确原文依据/);
});
