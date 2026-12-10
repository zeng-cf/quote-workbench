export function databaseUrl(value = process.env.DATABASE_URL) {
  const url = value?.trim();
  if (!url) throw new Error("DATABASE_URL 未配置；请显式设置 PostgreSQL 连接字符串。");
  let parsed: URL;
  try { parsed = new URL(url); }
  catch { throw new Error("DATABASE_URL 不是有效的 PostgreSQL 连接字符串。"); }
  if (!["postgres:", "postgresql:"].includes(parsed.protocol) || !parsed.hostname || !parsed.username || parsed.pathname.length < 2) {
    throw new Error("DATABASE_URL 必须包含 PostgreSQL 主机、用户和数据库名。");
  }
  if (process.env.NODE_ENV === "production" && !parsed.password) throw new Error("生产 DATABASE_URL 缺少 PostgreSQL 密码。");
  return url;
}
