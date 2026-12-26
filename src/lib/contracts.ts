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
  certifications: z.array(certificationSchema).max(12).nullable(),
  quantity: quantitySchema.nullable(),
}).strict();
export const maxQuoteLines = 50;
export const extractionSchema = z.object({ items: z.array(itemSchema).max(maxQuoteLines) }).strict();
export type EvidenceField = "category" | "voltage" | "current" | "protection" | "certifications" | "quantity";
export type ExtractedItem = z.infer<typeof itemSchema> & { needsConfirmation?: EvidenceField[] };

export const fieldLabels = { category: "品类", voltage: "额定电压", current: "额定电流", protection: "防护等级", certifications: "认证要求", quantity: "数量" } as const;
export const confirmationSchema = z.object({
  needsConfirmation: z.boolean(),
  missingFields: z.array(z.enum(Object.keys(fieldLabels) as EvidenceField[])).max(6),
  confirmationQuestion: z.string().trim().max(120).nullable(),
});
export type Decision = z.infer<typeof confirmationSchema> & { origin: "baseline" | "model" | "guard" | "fallback" | "alias" };
export type EvalLine = Decision & { skuCode: string | null; spec: ExtractedItem; recalled?: string[] };

export const uploadKinds = ["xlsx", "xls", "pdf", "png", "jpg", "jpeg", "webp"] as const;
export const maxUploadBytes = 3 * 1024 * 1024;
export const maxSourceBlocks = 250;
export const maxQuoteText = 16_000;
export const sourceLabelSchema = z.string().trim().min(1).max(120).regex(/^[^\p{Cc}\p{Cf}]+$/u);
const sourceSpanSchema = z.object({ start: z.number().int().min(0), end: z.number().int().positive(), label: sourceLabelSchema }).strict();
export type SourceSpan = z.infer<typeof sourceSpanSchema>;
export type UploadResult = { text: string; sources: SourceSpan[]; title?: string };

/** 来源标签不进入模型或别名键；区间必须与文本逐块对齐且不能重叠。 */
export const parseSchema = z.object({
  text: z.string().trim().min(1).max(maxQuoteText), title: z.string().trim().min(1).max(100),
  sources: z.array(sourceSpanSchema).max(maxSourceBlocks).optional(),
  engine: z.enum(["auto", "local"]).optional(),
}).strict().refine(({ text, sources }) => !sources || sources.every((span, index) =>
  span.start === (index ? sources[index - 1].end + 1 : 0) && span.end > span.start && span.end <= text.length &&
  (index === sources.length - 1 ? span.end === text.length : text[span.end] === "\n")), { path: ["sources"], message: "来源区间与原文不一致。" });
export const editSchema = z.object({ id: z.string().uuid(), skuId: z.string().uuid(), quantity: quantitySchema, unitPrice: priceSchema }).strict();
export const reviewSchema = z.object({
  requestId: z.string().uuid(), reviewToken: z.string().regex(/^[a-f0-9]{64}$/), action: z.enum(["review", "export"]), confirmed: z.literal(true), acknowledgeRisks: z.boolean(),
  title: z.string().trim().min(1).max(100).optional(),
  lines: z.array(editSchema).min(1).max(maxQuoteLines),
}).strict();
export const evalInputSchema = z.object({ compare: z.boolean().default(false) }).strict();

export type PublicProduct = {
  id: string; skuCode: string; name: string; category: Category; ratedVoltage: number;
  ratedCurrent: number; protectionLevel: string; certifications: Certification[]; standardPrice: number;
};
export type Product = PublicProduct & { baseCost: number };
export type RiskFlag = { code: "evidence" | "missing" | "unmatched" | "voltage" | "current" | "protection" | "certification" | "margin"; message: string; fields?: EvidenceField[] };
export type QuoteLine = Partial<Decision> & { id: string; spec: ExtractedItem; skuId: string | null; quantity: number | null; unitPrice: number | null; sources?: string[]; matched_by?: "alias_flywheel"; candidateSkuIds?: string[] };
export type HistoryQuote = { id: string; title: string; similarity: number; total: number; details: { skuCode: string; quantity: number; unitPrice: number }[] };
export type ParseResult = { requestId: string; reviewToken: string; title: string; mode: string; notice?: string; canPersist?: boolean; lines: (QuoteLine & { riskFlags: RiskFlag[] })[]; history: HistoryQuote[] };
export type ParseProgress = { type: "row"; index: number } & ({ status: "streaming" } | { status: "verified"; spec: ExtractedItem });
export type ParseEvent = ParseProgress | { type: "start"; notice?: string } | { type: "done"; result: ParseResult } | { type: "error"; message: string };
export const quoteStreamType = "application/x-ndjson";
export type ExportLine = { id?: string; skuCode: string; name: string; specSummary?: string; quantity: number; unitPrice: number; total: number; warnings?: string[]; marginWarning?: boolean };
export type ExportResult = { title: string; lines: ExportLine[] };
export type ReviewResult = ExportResult & { aliasesLearned: number; persisted: boolean; marginWarningCount?: number };
export type EvalMeasurement = { lines?: EvalLine[]; batchId: string; completedAt: string; mode: string; fieldAccuracy: number; skuAccuracy: number; latencyMs: number; failed: boolean };
export type Benchmark = { caseType: "spec_complete" | "insufficient" | "control"; expectedNeedsConfirmation: boolean; expectedSkuCodes: string[]; id: string; sampleName: string; rawMessyInput: string; expectedCount: number; baseline: EvalMeasurement | null; hybrid: EvalMeasurement | null };
