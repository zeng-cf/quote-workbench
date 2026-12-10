import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { productCatalog, quoteItems, quoteRequests } from "@/db/schema";
import { extractSpecs, extractionMode } from "./ai";
import { type ExportResult, type ExtractedItem, type HistoryQuote, type ParseResult, type QuoteLine, type reviewSchema } from "./contracts";
import { InputError } from "./http";
import { audit, candidates, marginBps, similarity } from "./rules";
import type { z } from "zod";

/** 将数据库可空规格列还原成共享的审校输入。 */
function readSpec(item: typeof quoteItems.$inferSelect): ExtractedItem {
  return { raw: item.rawSpecText, category: item.parsedCategory, voltage: item.parsedVoltage, current: item.parsedCurrent,
    protection: item.protectionLevel, certifications: item.certifications, quantity: item.quantity };
}

/** 以稳定次序读取内部脱敏标准品；编辑和导出仍重新读取数据库版本。 */
export function listProducts() { return db.select().from(productCatalog).orderBy(asc(productCatalog.skuCode)); }

/** 仅查询标记为历史的脱敏案例，按规格相似度取前两份并附计价明细。 */
async function recallHistory(specs: ExtractedItem[]): Promise<HistoryQuote[]> {
  const sources = await db.select({ request: quoteRequests, item: quoteItems, sku: productCatalog.skuCode }).from(quoteRequests)
    .innerJoin(quoteItems, eq(quoteItems.requestId, quoteRequests.id))
    .innerJoin(productCatalog, eq(quoteItems.matchedSkuId, productCatalog.id))
    .where(eq(quoteRequests.isHistorical, true)).orderBy(asc(quoteRequests.id), asc(quoteItems.position));
  const grouped = new Map<string, { quote: HistoryQuote; specs: ExtractedItem[] }>();
  for (const { request, item, sku } of sources) {
    const group = grouped.get(request.id) ?? { quote: { id: request.id, title: request.title, similarity: 0, total: 0, details: [] }, specs: [] };
    group.specs.push(readSpec(item));
    if (item.quantity !== null && item.unitPrice !== null) {
      group.quote.details.push({ skuCode: sku, quantity: item.quantity, unitPrice: item.unitPrice });
      group.quote.total += item.quantity * item.unitPrice;
    }
    grouped.set(request.id, group);
  }
  return [...grouped.values()].map(({ quote, specs: historySpecs }) => ({ ...quote, similarity: similarity(specs, historySpecs) }))
    .sort((left, right) => right.similarity - left.similarity || left.id.localeCompare(right.id)).slice(0, 2);
}

/** 结构化提取后才进行代码匹配；事务保存草稿及其原始证据和预警。 */
export async function createQuote(title: string, text: string, allowExternalModel: boolean): Promise<ParseResult> {
  const mode = extractionMode(allowExternalModel);
  const products = await listProducts();
  if (!products.length) throw new InputError("标准产品库为空，请先运行 pnpm db:seed。", 503);
  let specs: ExtractedItem[];
  try { specs = await extractSpecs(text, allowExternalModel); }
  catch { throw new InputError(mode.startsWith("AI") ? "模型抽取失败：请检查接口配置、响应时间和返回结构。" : "规则演示无法校验这些规格；请检查数量、单位和行数。", mode.startsWith("AI") ? 502 : 422); }
  if (!specs.length) throw new InputError("没有识别到明细，请使用示例或补充清晰的品类、规格和数量。", 422);
  const history = await recallHistory(specs);
  return db.transaction(async (tx) => {
    const [request] = await tx.insert(quoteRequests).values({ title, rawInputText: text }).returning();
    const lines = specs.map((spec, position) => {
      const product = candidates(spec, products)[0];
      const line: QuoteLine = { id: crypto.randomUUID(), spec, skuId: product?.id ?? null, quantity: spec.quantity, unitPrice: product?.standardPrice ?? null };
      return { line, product, position, riskFlags: audit(line, product) };
    });
    await tx.insert(quoteItems).values(lines.map(({ line, product, position, riskFlags }) => ({
      id: line.id, requestId: request.id, position, rawSpecText: line.spec.raw, parsedCategory: line.spec.category,
      parsedVoltage: line.spec.voltage, parsedCurrent: line.spec.current, protectionLevel: line.spec.protection,
      certifications: line.spec.certifications, quantity: line.quantity, matchedSkuId: line.skuId,
      unitPrice: line.unitPrice, marginRate: product ? marginBps(line.unitPrice, product.baseCost) : null, riskFlags,
    })));
    return { requestId: request.id, title, mode, history, lines: lines.map(({ line, riskFlags }) => ({ ...line, riskFlags })) };
  });
}

/** 锁定询价、核对全量明细和 SKU、重算风险；导出返回不含内部成本的审定快照。 */
export async function reviewQuote(input: z.infer<typeof reviewSchema>): Promise<ExportResult> {
  return db.transaction(async (tx) => {
    const [request] = await tx.select().from(quoteRequests).where(eq(quoteRequests.id, input.requestId)).for("update");
    if (!request || request.isHistorical) throw new InputError("询价单不存在。", 404);
    const stored = await tx.select().from(quoteItems).where(eq(quoteItems.requestId, request.id)).orderBy(asc(quoteItems.position));
    const products = new Map((await tx.select().from(productCatalog)).map((product) => [product.id, product]));
    const pending = new Map(input.lines.map((line) => [line.id, line]));
    if (pending.size !== input.lines.length || stored.length !== pending.size) throw new InputError("审校必须提交完整且不重复的明细。", 422);
    const lines = stored.map((item, index) => {
      const edit = pending.get(item.id);
      if (!edit) throw new InputError("包含不属于该询价的明细。", 422);
      const product = products.get(edit.skuId);
      if (!product || product.category !== item.parsedCategory) throw new InputError(`第 ${index + 1} 行未选中有效的同品类 SKU。`, 422);
      if (request.status === "exported" && (input.action !== "export" || item.unitPrice !== edit.unitPrice || item.quantity !== edit.quantity || item.matchedSkuId !== edit.skuId)) {
        throw new InputError("已导出快照不可改写；请重新解析创建新询价。", 409);
      }
      const riskFlags = request.status === "exported" ? item.riskFlags : audit({ ...edit, spec: readSpec(item) }, product);
      return { edit, product, riskFlags };
    });
    if (lines.some((line) => line.riskFlags.length) && !input.acknowledgeRisks) throw new InputError("仍有防呆预警：请核对原因，并明确确认承担例外后再提交。", 409);
    if (request.status !== "exported") {
      for (const { edit, product, riskFlags } of lines) await tx.update(quoteItems).set({ quantity: edit.quantity, matchedSkuId: edit.skuId,
        unitPrice: edit.unitPrice, marginRate: marginBps(edit.unitPrice, product.baseCost), riskFlags }).where(eq(quoteItems.id, edit.id));
      await tx.update(quoteRequests).set({ status: input.action === "export" ? "exported" : "reviewed" }).where(eq(quoteRequests.id, request.id));
    }
    return { title: request.title, lines: lines.map(({ edit, product }) => ({ skuCode: product.skuCode, name: product.name,
      quantity: edit.quantity, unitPrice: edit.unitPrice, total: edit.quantity * edit.unitPrice })) };
  });
}
