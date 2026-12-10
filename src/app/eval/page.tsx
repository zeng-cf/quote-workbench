import { asc } from "drizzle-orm";
import { EvalBoard } from "@/components/eval-board";
import { db } from "@/db";
import { evalBenchmarks } from "@/db/schema";
import { extractionMode } from "@/lib/ai";

export const dynamic = "force-dynamic";

export default async function EvalPage() {
  const rows = await db.select().from(evalBenchmarks).orderBy(asc(evalBenchmarks.sampleName)).catch(() => []);
  return <EvalBoard mode={extractionMode()} samples={rows.map(({ expectedItems, lastRunAt, ...row }) => ({ ...row, expectedCount: expectedItems.length, lastRunAt: lastRunAt?.toISOString() ?? null }))} />;
}
