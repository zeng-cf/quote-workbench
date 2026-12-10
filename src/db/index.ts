import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { localDatabaseUrl } from "./config";
import * as schema from "./schema";

const shared = globalThis as typeof globalThis & { quoteSql?: ReturnType<typeof postgres> };

/** 复用开发热更新连接池；postgres.js 首次查询才发起实际连接。 */
export function connectDatabase(url = process.env.DATABASE_URL || localDatabaseUrl) {
  const client = postgres(url, { max: 5, connect_timeout: 5, idle_timeout: 20 });
  return { client, db: drizzle(client, { schema }) };
}

const client = shared.quoteSql ?? connectDatabase().client;
if (process.env.NODE_ENV !== "production") shared.quoteSql = client;
export const db = drizzle(client, { schema });
