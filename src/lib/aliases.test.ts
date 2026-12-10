import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { aliasCorrections, matchSku, normalizeAlias } from "./aliases";
import type { ExtractedItem, Product } from "./contracts";
import { audit } from "./rules";
import { publicProduct } from "./public-catalog";
import { issueReviewToken, ownsQuote } from "./review-access";

const spec: ExtractedItem = { raw: "断路器　４００Ｖ ３２Ａ IP20 Ce 数量：２", category: "断路器", voltage: 400, current: 32, protection: "IP20", certifications: ["CE"], quantity: 2 };
const product: Product = { id: "default", skuCode: "DEMO-A", name: "测试断路器", category: "断路器", ratedVoltage: 400, ratedCurrent: 32,
  protectionLevel: "IP20", certifications: ["CE"], baseCost: 100, standardPrice: 150 };

test("公开目录白名单排除内部成本和后续新增字段；审校令牌绑定报价", () => {
  const internal = { ...product, auditLog: "internal" };
  assert.deepEqual(Object.keys(publicProduct(internal)).sort(), ["id", "skuCode", "name", "category", "ratedVoltage", "ratedCurrent", "protectionLevel", "certifications", "standardPrice"].sort());
  const token = issueReviewToken("quote-a");
  assert.ok(ownsQuote("quote-a", token));
  assert.ok(!ownsQuote("quote-b", token));
  assert.ok(!ownsQuote("quote-a", "fake"));
});

test("别名键折叠全半角、大小写和空白，不折叠参数、小数及标点", () => {
  assert.equal(normalizeAlias(spec.raw), "断路器 400v 32a ip20 ce 数量:2");
  assert.equal(normalizeAlias("\t A\u00a0 B \n"), "a b");
  assert.notEqual(normalizeAlias(".5 A"), normalizeAlias("5 A"));
  assert.notEqual(normalizeAlias("±5V"), normalizeAlias("5V"));
  assert.equal(normalizeAlias("\u0000A"), null);
  assert.equal(normalizeAlias("断".repeat(667)), null);
});

test("别名优先于规则排名，但不跨品类，也不消除风险", () => {
  const chosen = { ...product, id: "manual", ratedCurrent: 63, certifications: ["CCC"], baseCost: 149 };
  const alias = new Map([[normalizeAlias(spec.raw)!, chosen.id]]);
  assert.equal(matchSku(spec, [product, chosen], new Map()).product?.id, product.id);
  const match = matchSku(spec, [product, chosen], alias);
  assert.equal(match.matched_by, "alias_flywheel");
  assert.equal(match.product?.id, chosen.id);
  assert.deepEqual(audit({ id: "row", spec, skuId: chosen.id, quantity: 2, unitPrice: 150 }, match.product).map(({ code }) => code), ["current", "certification", "margin"]);
  assert.equal(matchSku(spec, [product, { ...chosen, category: "接触器" }], alias).product?.id, product.id);
});

test("纠错计划仅学习 SKU 改动；同键去重，冲突不学习", () => {
  const line = { raw: spec.raw, before: product.id, after: "manual" };
  assert.deepEqual(aliasCorrections([line, { ...line, raw: normalizeAlias(line.raw)! }]), [{ rawDescription: normalizeAlias(line.raw), standardSkuId: "manual" }]);
  assert.deepEqual(aliasCorrections([{ ...line, before: line.after }]), []);
  assert.deepEqual(aliasCorrections([line, { ...line, after: "other" }]), []);
});

const testUrl = process.env.QUOTE_TEST_DATABASE_URL;
test("PostgreSQL：引擎落库、归一化召回、拒绝未确认预警、原子累计、不重复学习", { skip: !testUrl }, async (context) => {
  assert.match(new URL(testUrl!).pathname, /_test$/);
  const previous = process.env;
  process.env = { ...previous, DATABASE_URL: testUrl, DEMO_PASSCODE: "test-only", AI_PROVIDER: "openai", OPENAI_API_KEY: "test-placeholder" };
  context.after(() => { process.env = previous; });
  const { db } = await import("../db");
  const { productCatalog, quoteItems, quoteRequests, skuAliases } = await import("../db/schema");
  const { createQuote, reviewQuote } = await import("./quote-service");
  const { POST } = await import("../app/api/quote/review/route");
  context.after(() => (globalThis as typeof globalThis & { quoteSql?: { end: () => Promise<void> } }).quoteSql?.end());
  const marker = `测试${randomUUID().replace(/\d/g, (digit) => "零一二三四五六七八九"[Number(digit)])}`;
  const text = `断路器 400V 32A IP20 CE 2台 ${marker}`;
  const key = normalizeAlias(text)!;
  const catalog = await db.select().from(productCatalog);
  const chosen = catalog.find(({ skuCode }) => skuCode === "DEMO-CB-063")!;
  const initial = await createQuote("别名验证", text, false, [{ start: 0, end: text.length, label: "Excel · 测试 · 第 2 行" }]);
  const concurrent = await createQuote("别名验证并发", text, false);
  const initialLine = initial.lines[0];
  assert.notEqual(initialLine.skuId, chosen.id);
  assert.deepEqual(initialLine.sources, ["Excel · 测试 · 第 2 行"]);
  const [persisted] = await db.select().from(quoteItems).where(eq(quoteItems.id, initialLine.id));
  assert.deepEqual(persisted.sourceLabels, initialLine.sources);
  const edit = (draft: typeof initial) => ({ requestId: draft.requestId, reviewToken: draft.reviewToken, action: "review" as const, confirmed: true as const, acknowledgeRisks: true,
    lines: [{ id: draft.lines[0].id, skuId: chosen.id, quantity: 2, unitPrice: chosen.standardPrice }] });
  const request = edit(initial);
  const authorized = new Request("http://localhost", { headers: { "x-demo-passcode": "test-only" } });
  const review = (body: typeof request, passcode?: string) => POST(new Request("http://localhost/api/quote/review", { method: "POST",
    headers: { "content-type": "application/json", ...(passcode ? { "x-demo-passcode": passcode } : {}) }, body: JSON.stringify(body) }));
  const anonymous = await review(request);
  assert.equal(anonymous.status, 200);
  assert.partialDeepStrictEqual(await anonymous.json(), { persisted: false, aliasesLearned: 0 });
  assert.equal((await review({ ...request, reviewToken: concurrent.reviewToken }, "test-only")).status, 403);
  const [untouched] = await db.select().from(quoteRequests).where(eq(quoteRequests.id, initial.requestId));
  assert.equal(untouched.status, "draft");
  await assert.rejects(reviewQuote({ ...request, acknowledgeRisks: false }, authorized), /仍有防呆预警/);
  assert.deepEqual(await db.select().from(skuAliases).where(eq(skuAliases.rawDescription, key)), []);
  const reviewed = await Promise.all([reviewQuote(request, authorized), reviewQuote(edit(concurrent), authorized), reviewQuote(request, authorized)]);
  assert.deepEqual(reviewed.map(({ aliasesLearned }) => aliasesLearned).sort(), [0, 1, 1]);
  assert.equal((await reviewQuote({ ...request, action: "export" }, authorized)).aliasesLearned, 0);
  const [alias] = await db.select().from(skuAliases).where(eq(skuAliases.rawDescription, key));
  assert.equal(alias.confirmCount, 2);
  assert.equal(alias.standardSkuId, chosen.id);
  const fetchMock = context.mock.method(globalThis, "fetch", async () => { throw new Error("意外模型调用"); });
  const next = await createQuote("命中验证", text.replace("400V", "４００ｖ").replace(" 32A", "　 32a"), true);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(next.lines[0].skuId, chosen.id);
  assert.equal(next.lines[0].matched_by, "alias_flywheel");
  assert.ok(next.lines[0].riskFlags.some(({ code }) => code === "current"));
  await assert.rejects(db.insert(skuAliases).values({ rawDescription: " ", standardSkuId: chosen.id }));
  await assert.rejects(db.insert(skuAliases).values({ rawDescription: key, standardSkuId: chosen.id }));
  await assert.rejects(db.insert(skuAliases).values({ rawDescription: `非法计数 ${marker}`, standardSkuId: chosen.id, confirmCount: 0 }));
});
