import { sql } from "drizzle-orm";
import { bigint, boolean, check, integer, jsonb, numeric, pgEnum, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import type { Category, Certification, EvalMeasurement, ExtractedItem, RiskFlag } from "../lib/contracts";

/** 询价审校生命周期；下载前由服务器生成已审快照。 */
export const quoteStatus = pgEnum("quote_status", ["draft", "reviewed", "exported"]);

/** 脱敏产品主数据；价格统一以整数分存储。 */
export const productCatalog = pgTable("product_catalog", {
  id: uuid().primaryKey().defaultRandom(),
  skuCode: text("sku_code").notNull().unique(),
  name: text().notNull(),
  category: text().$type<Category>().notNull(),
  ratedVoltage: integer("rated_voltage").notNull(),
  ratedCurrent: numeric("rated_current", { precision: 9, scale: 3, mode: "number" }).notNull(),
  protectionLevel: text("protection_level").notNull(),
  certifications: jsonb("certifications_json").$type<Certification[]>().notNull(),
  baseCost: integer("base_cost").notNull(),
  standardPrice: integer("standard_price").notNull(),
}, (table) => [check("catalog_positive_values", sql`${table.ratedVoltage} > 0 and ${table.ratedCurrent} > 0 and ${table.baseCost} >= 0 and ${table.standardPrice} > 0`)]);

/** 每个归一化描述只指向一个 SKU；次数由人工确认在事务内原子累加。 */
export const skuAliases = pgTable("sku_aliases", {
  id: uuid().primaryKey().defaultRandom(),
  rawDescription: text("raw_description").notNull(),
  standardSkuId: uuid("standard_sku_id").notNull().references(() => productCatalog.id, { onDelete: "cascade" }),
  confirmCount: integer("confirm_count").notNull().default(1),
  lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("sku_aliases_raw_description_unique").on(table.rawDescription),
  check("sku_aliases_description_check", sql`octet_length(${table.rawDescription}) between 1 and 2000 and ${table.rawDescription} = btrim(${table.rawDescription}) and ${table.rawDescription} !~ '[[:space:]]{2,}' and ${table.rawDescription} !~ '[[:cntrl:]]'`),
  check("sku_aliases_count_check", sql`${table.confirmCount} > 0`),
]);

/** 询价主表；仅种子数据置为历史参考，现场草稿不进入历史召回。 */
export const quoteRequests = pgTable("quote_requests", {
  id: uuid().primaryKey().defaultRandom(),
  title: text().notNull(),
  rawInputText: text("raw_input_text").notNull(),
  status: quoteStatus().notNull().default("draft"),
  isHistorical: boolean("is_historical").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 明细独立保存提取规格与人工报价；毛利率存基点，防呆原因存结构化 JSON。 */
export const quoteItems = pgTable("quote_items", {
  id: uuid().primaryKey().defaultRandom(),
  requestId: uuid("request_id").notNull().references(() => quoteRequests.id, { onDelete: "cascade" }),
  position: integer().notNull(),
  rawSpecText: text("raw_spec_text").notNull(),
  sourceLabels: jsonb("source_labels").$type<string[]>(),
  parsedCategory: text("parsed_category").$type<Category>(),
  parsedVoltage: integer("parsed_voltage"),
  parsedCurrent: numeric("parsed_current", { precision: 9, scale: 3, mode: "number" }),
  protectionLevel: text("protection_level"),
  certifications: jsonb("certifications_json").$type<Certification[]>().notNull(),
  quantity: integer(),
  matchedSkuId: uuid("matched_sku_id").references(() => productCatalog.id),
  unitPrice: integer("unit_price"),
  marginRate: bigint("margin_rate", { mode: "number" }),
  riskFlags: jsonb("risk_flags_json").$type<RiskFlag[]>().notNull(),
}, (table) => [
  unique("quote_item_position").on(table.requestId, table.position),
  check("quote_item_money_qty", sql`(${table.unitPrice} is null or ${table.unitPrice} >= 0) and (${table.quantity} is null or ${table.quantity} > 0)`),
]);

/** 合成金标与最近一次评测结果；保留模式和异常，失败样本仍计入分母。 */
export const evalBenchmarks = pgTable("eval_benchmarks", {
  id: uuid().primaryKey().defaultRandom(),
  sampleName: text("sample_name").notNull().unique(),
  rawMessyInput: text("raw_messy_input").notNull(),
  caseType: text("case_type").$type<import("./demo-data").CaseType>().notNull().default("control"),
  expectedNeedsConfirmation: boolean("expected_needs_confirmation").notNull().default(false),
  expectedItems: jsonb("expected_items_json").$type<ExtractedItem[]>().notNull(),
  expectedSkuCodes: jsonb("expected_sku_codes").$type<string[]>(),
  baselineResult: jsonb("baseline_result").$type<EvalMeasurement>(),
  hybridResult: jsonb("hybrid_result").$type<EvalMeasurement>(),
  lastRunAccuracy: integer("last_run_accuracy"),
  latencyMs: integer("latency_ms"),
  lastRunMode: text("last_run_mode"),
  lastRunError: text("last_run_error"),
  previousLatencyMs: integer("previous_latency_ms"),
  previousRunMode: text("previous_run_mode"),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
});
