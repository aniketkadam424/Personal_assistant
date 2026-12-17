import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";
if (existsSync(".env")) process.loadEnvFile(".env");
export default defineConfig({
  schema: "packages/db/schema.prisma",
  migrations: { path: "packages/db/migrations" },
  datasource: { url: process.env.DATABASE_URL },
});
