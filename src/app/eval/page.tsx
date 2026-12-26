import type { Metadata } from "next";
import { asc } from "drizzle-orm";
import { EvalBoard } from "@/components/eval-board";
import { modelConfig } from "@/lib/ai";
import { db } from "@/db";
import { evalBenchmarks } from "@/db/schema";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "规则 vs 模型评测" };

export default async function EvalPage() {
  const rows = await db.select().from(evalBenchmarks).orderBy(asc(evalBenchmarks.sampleName));
  const runtimePasscodeKey = ["DEMO", "PASSCODE"].join("_");
  const hasPasscode = Boolean(globalThis.process.env[runtimePasscodeKey]?.trim());
  return <EvalBoard configured={!!modelConfig()} hasPasscode={hasPasscode} samples={rows.map(({ id, sampleName, rawMessyInput, caseType, expectedNeedsConfirmation, expectedSkuCodes, expectedItems, baselineResult, hybridResult }) => ({
    id, sampleName, rawMessyInput, caseType, expectedNeedsConfirmation, expectedSkuCodes: expectedSkuCodes ?? [], expectedCount: expectedItems.length, baseline: baselineResult, hybrid: hybridResult,
  }))} />;
}
