import type { ExtractedItem, Product } from "./contracts";
import { candidates, productRisks } from "./rules";

/** RRF 只在同品类、同硬约束风险层内影响默认建议；无法找到同层候选时保留规则首选。 */
export function shortlistSku(spec: ExtractedItem, products: Product[], rankedIds: readonly string[] = [], suggestedSkuCode?: string) {
  const ordered = candidates(spec, products);
  const baseline = ordered[0];
  const byId = new Map(ordered.map((product) => [product.id, product]));
  const shortlist = [...new Set(rankedIds)].flatMap((id) => byId.get(id) ?? []).slice(0, 5);
  const tier = (product: Product) => productRisks(spec, product).map((risk) => risk.code).join(",");
  const eligible = baseline ? shortlist.filter((hit) => tier(hit) === tier(baseline)) : [];
  const product = eligible.find((hit) => hit.skuCode === suggestedSkuCode) ?? eligible[0] ?? baseline;
  return { product, candidateSkuIds: shortlist.map((hit) => hit.id) };
}
