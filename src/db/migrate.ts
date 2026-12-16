import { loadEnvConfig } from "@next/env";
import { readFile } from "node:fs/promises";
import { connectDatabase } from "./index";

/** 顺序执行可重入 SQL；每份迁移事务化，并用事务锁避免并发部署互相竞争。 */
async function migrate() {
  loadEnvConfig(process.cwd(), true);
  const { client } = connectDatabase();
  try {
    for (const file of ["002_sku_aliases.sql", "003_hybrid_retrieval.sql", "004_confirmation_gold.sql"]) {
      const script = await readFile(new URL(`../../sql/${file}`, import.meta.url), "utf8");
      await client.begin(async (transaction) => {
        await transaction`select pg_advisory_xact_lock(137400025)`;
        await transaction.unsafe(script);
      });
      console.log(`已应用 ${file}`);
    }
  } finally { await client.end(); }
}

void migrate().catch((error: { code?: string }) => {
  console.error(`数据库迁移失败（${error.code ?? "配置或文件错误"}）；请检查 PostgreSQL 扩展权限和基础表。`);
  process.exitCode = 1;
});
