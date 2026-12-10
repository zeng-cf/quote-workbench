import { z } from "zod";

export const categories = ["断路器", "接触器", "继电器", "变频器", "熔断器", "浪涌保护器", "隔离开关", "电源模块"] as const;
export const categorySchema = z.enum(categories);
export type Category = z.infer<typeof categorySchema>;
export const certificationSchema = z.string().regex(/^[A-Z0-9][A-Z0-9 .&/-]{0,29}$/);
export type Certification = z.infer<typeof certificationSchema>;
export const quantitySchema = z.number().int().min(1).max(100_000);
export const priceSchema = z.number().int().min(0).max(100_000_000);

/** 提取仅包含原文规格，不接受模型提供的 SKU、价格、风险或计算结果。 */
export const itemSchema = z.object({
  raw: z.string().trim().min(1).max(4000),
  category: categorySchema.nullable(),
  voltage: z.number().int().min(1).max(100_000).nullable(),
  current: z.number().min(0.001).max(100_000).multipleOf(0.001).nullable(),
  protection: z.string().regex(/^IP[0-6X][0-9X]$/).nullable(),
  certifications: z.array(certificationSchema).max(12),
  quantity: quantitySchema.nullable(),
}).strict();
export const extractionSchema = z.object({ items: z.array(itemSchema).max(50) }).strict();
export type ExtractedItem = z.infer<typeof itemSchema>;

export const parseSchema = z.object({ text: z.string().trim().min(1).max(16_000), title: z.string().trim().min(1).max(100) }).strict();
export const editSchema = z.object({ id: z.string().uuid(), skuId: z.string().uuid(), quantity: quantitySchema, unitPrice: priceSchema }).strict();
export const reviewSchema = z.object({
  requestId: z.string().uuid(), action: z.enum(["review", "export"]), confirmed: z.literal(true), acknowledgeRisks: z.boolean(),
  lines: z.array(editSchema).min(1).max(50),
}).strict();
export const evalInputSchema = z.object({}).strict();

export type Product = {
  id: string; skuCode: string; name: string; category: Category; ratedVoltage: number;
  ratedCurrent: number; protectionLevel: string; certifications: Certification[]; baseCost: number; standardPrice: number;
};
export type RiskFlag = { code: "missing" | "unmatched" | "voltage" | "current" | "protection" | "certification" | "margin"; message: string };
export type QuoteLine = { id: string; spec: ExtractedItem; skuId: string | null; quantity: number | null; unitPrice: number | null };
export type HistoryQuote = { id: string; title: string; similarity: number; total: number; details: { skuCode: string; quantity: number; unitPrice: number }[] };
export type ParseResult = { requestId: string; title: string; mode: string; lines: (QuoteLine & { riskFlags: RiskFlag[] })[]; history: HistoryQuote[] };
export type ExportResult = { title: string; lines: { skuCode: string; name: string; quantity: number; unitPrice: number; total: number }[] };
export type Benchmark = {
  id: string; sampleName: string; rawMessyInput: string; expectedCount: number; lastRunAccuracy: number | null;
  latencyMs: number | null; previousLatencyMs: number | null; lastRunMode: string | null;
  previousRunMode: string | null; lastRunError: string | null; lastRunAt: string | null;
};
