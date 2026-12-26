import { extractSpecs, extractStreaming, extractionMode, inquiryRows, modelConfig, type MatchContext } from "./ai";
import { decide, direct } from "./confirmation";
import { aliasProduct } from "./aliases";
import { maxQuoteLines, type ExtractedItem, type ParseProgress, type Product } from "./contracts";
import { diagnosticCategory, InputError } from "./http";
import { recallSkuCandidates } from "./hybrid-retrieval";
import { shortlistSku } from "./retrieval-ranking";

export async function matchQuoteSpecs(text: string, products: Product[], options: {
  external: boolean; lookupAliases?: (rows: string[]) => Promise<ReadonlyMap<string, string>>;
  signal?: AbortSignal; progress?: (event: ParseProgress) => void;
}) {
  const rows = inquiryRows(text);
  const local = () => extractSpecs(text, false, options.signal).catch((error: unknown) => {
    if (error instanceof InputError) throw error;
    throw new InputError(`本地规则无法校验规格，请检查字段范围、单位或行数（单次最多 ${maxQuoteLines} 条明细）。`, 422);
  });
  if (!options.external || !modelConfig()) {
    return { mode: extractionMode(), notice: options.external ? "外部模型未配置，已使用纯本地规则。" : undefined,
      matches: (await local()).map((spec) => ({ spec, decision: direct(options.external ? "fallback" : "baseline"), recalled: [], ...shortlistSku(spec, products), alias: false })) };
  }

  if (rows.length > maxQuoteLines) throw new InputError(`询价共 ${rows.length} 行，超过单次 ${maxQuoteLines} 条明细上限，请拆分后重试。`, 422);
  const localByRaw = new Map((await local()).map((spec) => [spec.raw, spec]));
  const probes = rows.map((raw): ExtractedItem => localByRaw.get(raw) ?? {
    raw, category: null, voltage: null, current: null, protection: null, certifications: [], quantity: null,
  });
  const aliases = await options.lookupAliases?.(rows) ?? new Map<string, string>();
  const hits = probes.map((spec) => spec.needsConfirmation?.length ? undefined : aliasProduct(spec, products, aliases));
  const misses = probes.filter((_, index) => !hits[index]);
  const ranked = misses.length ? await recallSkuCandidates(misses) : new Map<number, string[]>();
  const catalog = new Map(products.map((product) => [product.id, product]));
  const matching: MatchContext[] = misses.map((_, index) => ({ top5: (ranked.get(index) ?? []).flatMap((id) => {
    const product = catalog.get(id);
    if (!product) return [];
    const { skuCode, category, ratedVoltage, ratedCurrent, protectionLevel } = product;
    if (!/^[A-Za-z0-9._/-]{1,64}$/.test(skuCode) || !/^IP[0-6X][0-9X]$/.test(protectionLevel)) return [];
    return [{ skuCode, category, ratedVoltage, ratedCurrent, protectionLevel }];
  }) }));
  const unresolved = misses.map(({ raw }) => raw).join("\n");
  options.signal?.throwIfAborted();
  const extracted = misses.length ? await (options.progress
    ? extractStreaming(unresolved, true, options.progress, options.signal, matching)
    : extractSpecs(unresolved, true, options.signal, matching)).catch((error: unknown) => {
      options.signal?.throwIfAborted();
      console.warn("QuoteWorkbench extraction failed", { category: diagnosticCategory(error) });
      throw new InputError("模型抽取或原文取证失败；请核对规格，或改用本地规则。", 502);
    }) : [];
  const byRaw = new Map<string, typeof extracted>();
  for (const item of extracted) {
    const group = byRaw.get(item.raw) ?? [];
    group.push(item);
    byRaw.set(item.raw, group);
  }
  let missIndex = 0;
  const matches = probes.flatMap((probe, index) => {
    const product = hits[index];
    if (product) return [{ spec: probe, decision: direct("alias"), recalled: [], product, candidateSkuIds: [] as string[], alias: true }];
    const ids = ranked.get(missIndex++);
    const item = byRaw.get(probe.raw)?.shift();
    if (!item && !localByRaw.has(probe.raw)) return [];
    const { suggestedSkuCode, decision = decide(probe), ...spec } = item ?? { ...probe, suggestedSkuCode: undefined, decision: undefined };
    const recalled = matching[missIndex - 1].top5.map(({ skuCode }) => skuCode);
    const confirmedSuggestion = matching[missIndex - 1].top5.some(({ skuCode }) => skuCode === suggestedSkuCode) ? suggestedSkuCode : undefined;
    const shortlist = shortlistSku(spec, products, ids, confirmedSuggestion);
    return [{ spec, decision, recalled, ...shortlist, product: decision.needsConfirmation ? undefined : shortlist.product, alias: false }];
  });
  return { mode: misses.length ? extractionMode(true) : "SKU 别名库（未调用模型）", notice: undefined, matches };
}
