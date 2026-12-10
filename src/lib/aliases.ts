import type { ExtractedItem, Product } from "./contracts";
import { candidates } from "./rules";

/** 只折叠全半角、大小写和空白；保留小数点、斜线、负号及规格数字。 */
export function normalizeAlias(raw: string) {
  const key = raw.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
  return key && !/[\p{Cc}\p{Cf}]/u.test(key) && Buffer.byteLength(key, "utf8") <= 2000 ? key : null;
}

/** 别名只能替换同品类候选 SKU，不能替换从原文取证的参数。 */
export function aliasProduct(spec: ExtractedItem, products: Product[], aliases: ReadonlyMap<string, string>) {
  const key = normalizeAlias(spec.raw);
  const aliasId = key === null ? undefined : aliases.get(key);
  return aliasId ? products.find((product) => product.id === aliasId && product.category === spec.category) : undefined;
}

/** 单独保留纯规则基线，供现有代码与回归测试使用。 */
export function matchSku(spec: ExtractedItem, products: Product[], aliases: ReadonlyMap<string, string>) {
  const alias = aliasProduct(spec, products, aliases);
  return alias ? { product: alias, matched_by: "alias_flywheel" as const } : { product: candidates(spec, products)[0] };
}

/** 比较已存 SKU 与本次确认结果。同一请求冲突描述不学习，重复描述只计一次。 */
export function aliasCorrections(lines: { raw: string; before: string | null; after: string }[]) {
  const keys = new Map<string, { sku: string; changed: boolean } | null>();
  for (const line of lines) {
    const key = normalizeAlias(line.raw);
    if (key === null) continue;
    const prior = keys.get(key);
    keys.set(key, prior === null || (prior && prior.sku !== line.after) ? null
      : { sku: line.after, changed: Boolean(prior?.changed || line.before !== line.after) });
  }
  return [...keys].flatMap(([rawDescription, entry]) => entry?.changed ? [{ rawDescription, standardSkuId: entry.sku }] : [])
    .sort((left, right) => left.rawDescription < right.rawDescription ? -1 : left.rawDescription > right.rawDescription ? 1 : 0);
}
