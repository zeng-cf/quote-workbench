/** SKU Top-1 命中率按原文行序比较；缺行、多行、未匹配都是错误。 */
export function skuAccuracy(expected: readonly string[], actual: readonly (string | null)[]) {
  const total = Math.max(expected.length, actual.length);
  const hits = expected.filter((sku, index) => actual[index] === sku).length;
  return total ? Math.round(hits * 10_000 / total) : 0;
}
