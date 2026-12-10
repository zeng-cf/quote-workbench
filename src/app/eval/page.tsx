import { asc } from "drizzle-orm";
import { EvalBoard } from "@/components/eval-board";
import { db } from "@/db";
import { evalBenchmarks } from "@/db/schema";

export const dynamic = "force-dynamic";

export default async function EvalPage() {
  const rows = await db.select().from(evalBenchmarks).orderBy(asc(evalBenchmarks.sampleName));
  return <EvalBoard samples={rows.map(({ id, sampleName, rawMessyInput, expectedItems, baselineResult, hybridResult }) => ({
    id, sampleName, rawMessyInput, expectedCount: expectedItems.length, baseline: baselineResult, hybrid: hybridResult,
  }))} />;
}
