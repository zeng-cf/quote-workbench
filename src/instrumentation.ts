import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { databaseUrl } from "./db/config";

export function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production" || process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD) return;
  try { databaseUrl(); }
  catch (error) {
    console.error(error instanceof Error ? error.message : "数据库配置无效。");
    process.exit(1);
  }
}
