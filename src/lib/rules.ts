import type { ExtractedItem, Product, PublicProduct, QuoteLine, RiskFlag } from "./contracts";

export const marginFloor = 1500;

/** 将人民币文本转换为整数分；拒绝指数、超限值和多余小数，不经浮点乘法。 */
export function parseCents(value: string) {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return cents <= 100_000_000 ? cents : null;
}

/** 以整数分格式化，避免界面展示与实际账面精度不一致。 */
export function money(cents: number) {
  return `¥${Math.trunc(cents / 100).toLocaleString("zh-CN")}.${String(cents % 100).padStart(2, "0")}`;
}

/** 计算展示用毛利基点；零价无定义，红线另用未舍入的整数交叉乘积比较。 */
export function marginBps(price: number | null, cost: number) {
  return price ? Math.round((price - cost) * 10_000 / price) : null;
}

/** IP 第一位允许较高等级覆盖；浸水/高压喷水等级不推断覆盖普通喷水等级。 */
function meetsProtection(actual: string, required: string) {
  const digit = (position: number) => actual[position] !== "X" && Number(actual[position]) >= Number(required[position]);
  const dust = required[2] === "X" || digit(2);
  const water = required[3] === "X" || actual[3] === required[3] ||
    (Number(actual[3]) <= 6 && digit(3));
  return dust && water;
}

/** 额定电压、电流按询价规格精确匹配；不代替工程师判断可替代性。 */
export function productRisks(spec: ExtractedItem, product: PublicProduct): RiskFlag[] {
  const flags: RiskFlag[] = [];
  if (spec.voltage !== null && spec.voltage !== product.ratedVoltage) flags.push({ code: "voltage", message: `[电压不符] 要求 ${spec.voltage} V，型号为 ${product.ratedVoltage} V。` });
  if (spec.current !== null && spec.current !== product.ratedCurrent) flags.push({ code: "current", message: `[电流不符] 要求 ${spec.current} A，型号为 ${product.ratedCurrent} A。` });
  if (spec.protection && !meetsProtection(product.protectionLevel, spec.protection)) flags.push({ code: "protection", message: `[防护不足] 要求 ${spec.protection}，型号为 ${product.protectionLevel}。` });
  const missing = (spec.certifications ?? []).filter((cert) => !product.certifications.includes(cert));
  if (missing.length) flags.push({ code: "certification", message: `[认证缺失] 要求 ${missing.join("、")}，型号仅有 ${product.certifications.join("、") || "无"}。` });
  return flags;
}

/** 只推荐同品类；优先满足硬约束，次选同电压/近电流，最后用 SKU 稳定排序。 */
export function candidates<CatalogProduct extends PublicProduct>(spec: ExtractedItem, catalog: CatalogProduct[]) {
  return catalog.filter((product) => product.category === spec.category)
    .map((product) => ({ product, count: productRisks(spec, product).length }))
    .sort((left, right) => left.count - right.count ||
      Number(right.product.ratedVoltage === spec.voltage) - Number(left.product.ratedVoltage === spec.voltage) ||
      Math.abs(left.product.ratedCurrent - (spec.current ?? 0)) - Math.abs(right.product.ratedCurrent - (spec.current ?? 0)) ||
      left.product.skuCode.localeCompare(right.product.skuCode))
    .map(({ product }) => product);
}

/** 客户端预览、服务端落库和导出都走同一套确定性审校规则。 */
export function auditPublic(line: QuoteLine, product?: PublicProduct): RiskFlag[] {
  const flags: RiskFlag[] = [];
  if (line.spec.needsConfirmation?.length) flags.push({ code: "evidence", fields: line.spec.needsConfirmation, message: "[待确认] 原文含否定或歧义；相关字段未自动采纳。" });
  const absent = [!line.spec.category && "品类", line.spec.voltage === null && "额定电压", line.spec.current === null && "额定电流", line.quantity === null && "数量", line.unitPrice === null && "单价"].filter(Boolean);
  if (absent.length) flags.push({ code: "missing", message: `[待确认] 缺少${absent.join("、")}。` });
  if (!product || product.category !== line.spec.category) return [...flags, { code: "unmatched", message: "[未匹配] 未选中同品类有效 SKU。" }];
  flags.push(...productRisks(line.spec, product));
  return flags;
}

export function audit(line: QuoteLine, product?: Product): RiskFlag[] {
  const flags = auditPublic(line, product);
  if (product && product.category === line.spec.category && line.unitPrice !== null && (line.unitPrice === 0 || (line.unitPrice - product.baseCost) * 10_000 < line.unitPrice * marginFloor)) {
    flags.push({ code: "margin", message: "[毛利预警] 单价为零，或毛利率低于 15% 红线。" });
  }
  return flags;
}

/** 按品类与电气规格的加权集合重叠计算相似度，不使用历史价格参与匹配。 */
export function similarity(left: ExtractedItem[], right: ExtractedItem[]) {
  const tokens = (items: ExtractedItem[]) => new Set(items.flatMap((item) => item.category ? [
    `C:${item.category}`, ...(item.voltage === null ? [] : [`V:${item.category}:${item.voltage}`]),
    ...(item.current === null ? [] : [`A:${item.category}:${item.current}`]),
  ] : []));
  const source = tokens(left);
  const target = tokens(right);
  const union = [...new Set([...source, ...target])];
  const weight = (token: string) => token.startsWith("C:") ? 3 : 1;
  return union.length ? Math.round(100 * union.filter((token) => source.has(token) && target.has(token)).reduce((sum, token) => sum + weight(token), 0) / union.reduce((sum, token) => sum + weight(token), 0)) : 0;
}

/** 按原文顺序比较六个字段；缺失/多余行各计六项错误，认证按集合比较。 */
export function fieldAccuracy(expected: ExtractedItem[], actual: ExtractedItem[]) {
  let correct = 0;
  const fieldCount = 6 * Math.max(expected.length, actual.length);
  const certKey = (values: string[] | null) => values === null ? null : [...new Set(values)].sort().join("|");
  for (const [index, gold] of expected.entries()) {
    const found = actual[index];
    if (!found) continue;
    for (const field of ["category", "voltage", "current", "protection", "quantity"] as const) correct += Number(gold[field] === found[field]);
    correct += Number(certKey(gold.certifications) === certKey(found.certifications));
  }
  return fieldCount ? Math.round(correct * 10_000 / fieldCount) : 0;
}
