import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { evalBenchmarks } from "@/db/schema";
import { extractionMode, modelConfig, verifyModelAccess } from "@/lib/ai";
import { evalInputSchema, type EvalMeasurement } from "@/lib/contracts";
import { skuAccuracy } from "@/lib/eval-metrics";
import { diagnosticCategory, errorResponse, InputError, readJson } from "@/lib/http";
import { hybridInstalled } from "@/lib/hybrid-retrieval";
import { listProducts } from "@/lib/quote-service";
import { matchQuoteSpecs } from "@/lib/quote-matching";
import { fieldAccuracy } from "@/lib/rules";

let running = false;
type Measurement = Omit<EvalMeasurement, "completedAt" | "batchId">;

/** 同一份金标执行不使用现场别名的基线与混合组。未实际调用的混合组不生成指标。 */
export async function POST(request: Request) {
  let acquired = false;
  try {
    const { compare } = await readJson(request, evalInputSchema);
    if (compare && !verifyModelAccess(request).allowExternalModel) {
      const hasPasscode = Boolean(request.headers.get("x-demo-passcode")?.trim());
      throw new InputError(hasPasscode ? "外部模型口令无效，请向管理员确认口令后重试。" : "对照评测需要填写有效的外部模型口令。", 403);
    }
    if (compare && !modelConfig()) throw new InputError("尚未配置外部模型，无法运行混合组。", 503);
    if (running) throw new InputError("另一个评测批次正在运行，请稍后重试。", 409);
    acquired = running = true;
    if (compare && !await hybridInstalled()) throw new InputError("尚未启用混合召回，请先运行数据库迁移。", 503);
    const [samples, products] = await Promise.all([db.select().from(evalBenchmarks).orderBy(asc(evalBenchmarks.sampleName)), listProducts()]);
    const skuCodes = new Set(products.map((product) => product.skuCode));
    if (!samples.length || samples.some(({ expectedItems, expectedSkuCodes, expectedNeedsConfirmation }) => !expectedSkuCodes || expectedSkuCodes.length !== (expectedNeedsConfirmation ? 0 : expectedItems.length) ||
      expectedSkuCodes.some((sku) => !skuCodes.has(sku)))) throw new InputError("金标 SKU 或目录不完整，请先运行 npm run db:seed。", 503);
    const runSample = async (sample: typeof samples[number], hybrid: boolean): Promise<Measurement> => {
      const mode = extractionMode(hybrid);
      const start = performance.now();
      const metric = (fieldAccuracy: number, skuAccuracy: number, failed: boolean) => ({ mode, fieldAccuracy, skuAccuracy, failed,
        latencyMs: Math.round((performance.now() - start) * 100) / 100 });
      try {
        const { matches } = await matchQuoteSpecs(sample.rawMessyInput, products, { external: hybrid, signal: request.signal });
        const specs = matches.map(({ spec }) => spec);
        const matched = matches.map(({ product }) => product?.skuCode ?? null);
        const lines = matches.map(({ spec, decision, recalled }, index) => ({ ...decision, spec, recalled, skuCode: matched[index] }));
        return { ...metric(fieldAccuracy(sample.expectedItems, specs), skuAccuracy(sample.expectedSkuCodes!, matched), false), lines };
      } catch (error) {
        console.warn("QuoteWorkbench eval sample failed", { sampleId: sample.id, arm: hybrid ? "hybrid" : "baseline", category: diagnosticCategory(error) });
        return { ...metric(0, 0, true), lines: [] };
      }
    };
    const results: { id: string; baseline: Measurement; hybrid: Measurement | null }[] = [];
    for (let offset = 0; offset < samples.length; offset += 2) {
      request.signal.throwIfAborted();
      results.push(...await Promise.all(samples.slice(offset, offset + 2).map(async (sample) => ({ id: sample.id,
        baseline: await runSample(sample, false), hybrid: compare ? await runSample(sample, true) : null }))));
    }
    request.signal.throwIfAborted();
    const batch = { completedAt: new Date().toISOString(), batchId: crypto.randomUUID() };
    await db.transaction(async (tx) => {
      for (const { id, baseline, hybrid } of results) await tx.update(evalBenchmarks).set({ baselineResult: { ...baseline, ...batch },
        ...(hybrid ? { hybridResult: { ...hybrid, ...batch } } : {}) }).where(eq(evalBenchmarks.id, id));
    });
    return Response.json({ compare, count: results.length, baselineFailures: results.filter(({ baseline }) => baseline.failed).length,
      hybridFailures: compare ? results.filter(({ hybrid }) => hybrid?.failed).length : null });
  } catch (error) { return errorResponse(error); }
  finally { if (acquired) running = false; }
}
