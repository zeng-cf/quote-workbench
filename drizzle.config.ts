import { loadEnvConfig } from "@next/env";
import { defineConfig } from "drizzle-kit";
import { localDatabaseUrl } from "./src/db/config";

loadEnvConfig(process.cwd(), true);

export default defineConfig({
  dialect: "postgresql",
  schema: "./drizzle/schema.ts",
  dbCredentials: { url: process.env.DATABASE_URL || localDatabaseUrl },
});
