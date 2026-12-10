import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { evalBenchmarks } from "@/db/schema";
import { extractSpecs, extractionMode, verifyModelAccess } from "@/lib/ai";
import { evalInputSchema, type ExtractedItem } from "@/lib/contracts";
import { errorResponse, InputError, readJson } from "@/lib/http";
import { fieldAccuracy } from "@/lib/rules";

/** 对全量金标以每批最多五条并发评测；失败计零，整批新旧结果原子更新。 */
export async function POST(request: Request) {
  const { allowExternalModel } = verifyModelAccess(request);
  try {
    await readJson(request, evalInputSchema);
    const samples = await db.select().from(evalBenchmarks).orderBy(asc(evalBenchmarks.sampleName));
    if (!samples.length) throw new InputError("未找到金标数据，请先运行 pnpm db:seed。", 503);
    const mode = extractionMode(allowExternalModel);
    const results: { id: string; accuracy: number; latency: number; error: string | null }[] = [];
    for (let offset = 0; offset < samples.length; offset += 5) {
      results.push(...await Promise.all(samples.slice(offset, offset + 5).map(async (sample) => {
        const start = performance.now();
        let extracted: ExtractedItem[] = [];
        let error: string | null = null;
        try { extracted = await extractSpecs(sample.rawMessyInput, allowExternalModel); }
        catch { error = "抽取失败：模型超时、接口异常或结构校验未通过。"; }
        return { id: sample.id, accuracy: fieldAccuracy(sample.expectedItems, extracted), latency: Math.max(1, Math.round(performance.now() - start)), error };
      })));
    }
    const completed = new Date();
    await db.transaction(async (tx) => {
      for (const result of results) {
        await tx.update(evalBenchmarks).set({ lastRunAccuracy: result.accuracy, latencyMs: result.latency,
          lastRunMode: mode, lastRunError: result.error, lastRunAt: completed,
          previousLatencyMs: evalBenchmarks.latencyMs, previousRunMode: evalBenchmarks.lastRunMode,
        }).where(eq(evalBenchmarks.id, result.id));
      }
    });
    return Response.json({ mode, count: results.length, failures: results.filter((result) => result.error).length,
      accuracy: Math.round(results.reduce((sum, result) => sum + result.accuracy, 0) / results.length),
      latencyMs: Math.round(results.reduce((sum, result) => sum + result.latency, 0) / results.length) });
  } catch (error) { return errorResponse(error); }
}
