import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { databaseUrl } from "./config";
import * as schema from "./schema";

const shared = globalThis as typeof globalThis & { quoteSql?: ReturnType<typeof postgres> };

/** 复用开发热更新连接池；postgres.js 首次查询才发起实际连接。 */
export function connectDatabase(url?: string) {
  const client = postgres(databaseUrl(url), { max: 5, connect_timeout: 5, idle_timeout: 20 });
  return { client, db: drizzle(client, { schema }) };
}

let database: ReturnType<typeof connectDatabase>["db"] | undefined;
function activeDatabase() {
  if (!database) {
    const client = shared.quoteSql ?? connectDatabase().client;
    if (process.env.NODE_ENV !== "production") shared.quoteSql = client;
    database = drizzle(client, { schema });
  }
  return database;
}

export const db = new Proxy({} as ReturnType<typeof activeDatabase>, {
  get(_target, key) {
    const active = activeDatabase();
    const value: unknown = Reflect.get(active, key);
    return typeof value === "function" && key !== "$client" ? value.bind(active) : value;
  },
});
