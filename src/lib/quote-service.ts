import { asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { productCatalog, quoteItems, quoteRequests, skuAliases } from "@/db/schema";
import { aliasCorrections, normalizeAlias } from "./aliases";
import { type ReviewResult, type ExtractedItem, type HistoryQuote, type ParseProgress, type ParseResult, type QuoteLine, type SourceSpan, type reviewSchema } from "./contracts";
import { InputError } from "./http";
import { publicProduct } from "./public-catalog";
import { matchQuoteSpecs } from "./quote-matching";
import { canPersistReview, issueReviewToken, ownsQuote } from "./review-access";
import { audit, marginBps, similarity } from "./rules";
import { locateSources } from "./source-spans";
import type { z } from "zod";

/** 将数据库可空规格列还原成共享的审校输入。 */
function readSpec(item: typeof quoteItems.$inferSelect): ExtractedItem {
  const needsConfirmation = item.riskFlags.find(({ code }) => code === "evidence")?.fields;
  return { raw: item.rawSpecText, category: item.parsedCategory, voltage: item.parsedVoltage, current: item.parsedCurrent,
    protection: item.protectionLevel, certifications: needsConfirmation?.includes("certifications") ? null : item.certifications,
    quantity: item.quantity, ...(needsConfirmation ? { needsConfirmation } : {}) };
}

/** 以稳定次序读取内部脱敏标准品；编辑和导出仍重新读取数据库版本。 */
export function listProducts() { return db.select().from(productCatalog).orderBy(asc(productCatalog.skuCode)); }
export async function listPublicProducts() { return (await listProducts()).map(publicProduct); }

/** 仅查询标记为历史的脱敏案例，按规格相似度取前两份并附计价明细。 */
async function recallHistory(specs: ExtractedItem[]): Promise<HistoryQuote[]> {
  if (!specs.length) return [];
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

/** 先按可信来源行匹配，再保存原文、来源和确定性预警。 */
export async function createQuote(title: string, text: string, allowExternalModel: boolean, sources: SourceSpan[] = [],
  options: { signal?: AbortSignal; progress?: (event: ParseProgress) => void; notice?: string } = {}): Promise<ParseResult> {
  options.signal?.throwIfAborted();
  const products = await listProducts();
  if (!products.length) throw new InputError("标准产品库为空，请先运行 pnpm db:seed。", 503);
  const { mode, notice, matches } = await matchQuoteSpecs(text, products, {
    external: allowExternalModel, signal: options.signal, progress: options.progress,
    lookupAliases: async (rows) => {
      const keys = [...new Set(rows.map(normalizeAlias).filter((key) => key !== null))];
      const records = keys.length ? await db.select({ key: skuAliases.rawDescription, sku: skuAliases.standardSkuId })
        .from(skuAliases).where(inArray(skuAliases.rawDescription, keys)) : [];
      return new Map(records.map(({ key, sku }) => [key, sku]));
    },
  });
  options.signal?.throwIfAborted();
  const specs = matches.map(({ spec }) => spec);
  if (!specs.length) throw new InputError("没有识别到明细，请使用示例或补充清晰的品类、规格和数量。", 422);
  const history = await recallHistory(matches.filter(({ decision }) => !decision.needsConfirmation).map(({ spec }) => spec));
  const positions = locateSources(text, sources, specs.map(({ raw }) => raw));
  options.signal?.throwIfAborted();
  return db.transaction(async (tx) => {
    options.signal?.throwIfAborted();
    const [request] = await tx.insert(quoteRequests).values({ title, rawInputText: text }).returning();
    const lines = matches.map(({ spec, product, candidateSkuIds, alias, decision }, position) => {
      const line: QuoteLine = { ...decision, id: crypto.randomUUID(), spec, skuId: product?.id ?? null, quantity: spec.quantity,
        unitPrice: product?.standardPrice ?? null, sources: positions[position], matched_by: alias ? "alias_flywheel" : undefined, candidateSkuIds };
      return { line, product, position, riskFlags: audit(line, product) };
    });
    await tx.insert(quoteItems).values(lines.map(({ line, product, position, riskFlags }) => ({
      id: line.id, requestId: request.id, position, rawSpecText: line.spec.raw, sourceLabels: line.sources?.length ? line.sources : null, parsedCategory: line.spec.category,
      parsedVoltage: line.spec.voltage, parsedCurrent: line.spec.current, protectionLevel: line.spec.protection,
      certifications: line.spec.certifications ?? [], quantity: line.quantity, matchedSkuId: line.skuId,
      unitPrice: line.unitPrice, marginRate: product ? marginBps(line.unitPrice, product.baseCost) : null, riskFlags,
    })));
    options.signal?.throwIfAborted();
    return { requestId: request.id, reviewToken: issueReviewToken(request.id), title, mode, notice: options.notice ?? notice, history,
      lines: lines.map(({ line, riskFlags }) => ({ ...line, riskFlags: riskFlags.filter(({ code }) => code !== "margin") })) };
  });
}

/** 锁定询价并重算风险；仅在审校通过后，从实际 SKU 变更写入别名。 */
export async function reviewQuote(input: z.infer<typeof reviewSchema>, caller: Request): Promise<ReviewResult> {
  if (!ownsQuote(input.requestId, input.reviewToken)) throw new InputError("无权审校此询价，请在当前会话重新解析。", 403);
  const mayPersist = canPersistReview(caller);
  if (!mayPersist && !input.acknowledgeRisks) throw new InputError("演示审校须确认已核对可能存在的预警。", 409);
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
      return { edit, product, riskFlags, item };
    });
    if (lines.some((line) => line.riskFlags.length) && !input.acknowledgeRisks) {
      const margin = lines.some(({ riskFlags }) => riskFlags.some(({ code }) => code === "margin"));
      throw new InputError(`仍有防呆预警${margin ? "（含毛利红线）" : ""}：请核对原因，并明确确认承担例外后再提交。`, 409);
    }
    const finalTitle = input.title ?? request.title;
    let aliasesLearned = 0;
    if (mayPersist && request.status !== "exported") {
      const corrections = aliasCorrections(lines.filter(({ riskFlags }) => !riskFlags.some(({ code }) => code === "evidence"))
        .map(({ edit, item }) => ({ raw: item.rawSpecText, before: item.matchedSkuId, after: edit.skuId })));
      if (corrections.length) {
        await tx.insert(skuAliases).values(corrections).onConflictDoUpdate({ target: skuAliases.rawDescription, set: {
          standardSkuId: sql`excluded.standard_sku_id`, confirmCount: sql`${skuAliases.confirmCount} + 1`, lastConfirmedAt: sql`now()`,
        } });
        aliasesLearned = corrections.length;
      }
      for (const { edit, product, riskFlags } of lines) await tx.update(quoteItems).set({ quantity: edit.quantity, matchedSkuId: edit.skuId,
        unitPrice: edit.unitPrice, marginRate: marginBps(edit.unitPrice, product.baseCost), riskFlags }).where(eq(quoteItems.id, edit.id));
      await tx.update(quoteRequests).set({ title: finalTitle, status: input.action === "export" ? "exported" : "reviewed" }).where(eq(quoteRequests.id, request.id));
    }
    const marginWarningCount = lines.filter(({ riskFlags }) => riskFlags.some(({ code }) => code === "margin")).length;
    return {
      title: finalTitle, aliasesLearned, persisted: mayPersist, marginWarningCount,
      lines: lines.map(({ edit, product, riskFlags }) => ({
        id: edit.id,
        skuCode: product.skuCode,
        name: product.name,
        specSummary: `${product.ratedVoltage}V / ${product.ratedCurrent}A / ${product.protectionLevel}${product.certifications.length ? ` / ${product.certifications.join("、")}` : ""}`,
        quantity: edit.quantity,
        unitPrice: edit.unitPrice,
        total: edit.quantity * edit.unitPrice,
        warnings: riskFlags.filter(({ code }) => code !== "margin").map(({ message }) => message),
        marginWarning: riskFlags.some(({ code }) => code === "margin"),
      })),
    };
  });
}
