import { sql } from "drizzle-orm";
import { db } from "../db";
import type { ExtractedItem } from "./contracts";
import { InputError } from "./http";

/** 在评测支付模型费用前检查迁移；数据库不可用仍作为错误处理。 */
export async function hybridInstalled() {
  const [row] = await db.execute<{ installed: boolean }>(sql`select to_regprocedure('quote_hybrid_skus(jsonb)') is not null as installed`);
  return row.installed;
}

/** 只提交有原文品类依据的行，一批 SQL 返回每行 RRF 前五，不传价格给检索层。 */
export async function recallSkuCandidates(specs: readonly ExtractedItem[], matched = new Set<number>(), required = false) {
  const input = specs.flatMap((spec, line_no) => !spec.category || matched.has(line_no) ? [] : [{ line_no, category: spec.category,
    query_text: [spec.category, spec.voltage !== null ? `${spec.voltage}v` : "", spec.current !== null ? `${spec.current}a` : "",
      spec.protection, spec.raw.replaceAll("\0", " ")].filter(Boolean).join(" ").slice(0, 512),
  }]);
  const ranked = new Map<number, string[]>();
  if (!input.length) return ranked;
  try {
    const rows = await db.execute<{ line_no: number; sku_id: string }>(sql`
      select line_no, sku_id from quote_hybrid_skus(${JSON.stringify(input)}::jsonb) order by line_no, rrf_score desc, sku_id`);
    for (const { line_no, sku_id } of rows) {
      const hits = ranked.get(line_no) ?? [];
      hits.push(sku_id);
      ranked.set(line_no, hits);
    }
  } catch (error) {
    const code = (error instanceof Error ? error.cause : error) as { code?: string } | undefined;
    if (!required && code?.code === "42883") throw new InputError("混合召回尚未初始化，请运行数据库迁移或改用本地规则。", 503);
    throw error;
  }
  return ranked;
}
