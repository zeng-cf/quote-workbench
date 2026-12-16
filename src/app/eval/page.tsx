import { asc } from "drizzle-orm";
import { EvalBoard } from "@/components/eval-board";
import { modelConfig } from "@/lib/ai";
import { db } from "@/db";
import { evalBenchmarks } from "@/db/schema";

export const dynamic = "force-dynamic";

export default async function EvalPage() {
  const rows = await db.select().from(evalBenchmarks).orderBy(asc(evalBenchmarks.sampleName));
  return <EvalBoard configured={!!modelConfig()} hasPasscode={!!process.env.DEMO_PASSCODE?.trim()} samples={rows.map(({ id, sampleName, rawMessyInput, caseType, expectedNeedsConfirmation, expectedSkuCodes, expectedItems, baselineResult, hybridResult }) => ({
    id, sampleName, rawMessyInput, caseType, expectedNeedsConfirmation, expectedSkuCodes: expectedSkuCodes ?? [], expectedCount: expectedItems.length, baseline: baselineResult, hybrid: hybridResult,
  }))} />;
}
