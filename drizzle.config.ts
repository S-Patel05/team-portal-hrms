import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  // Pricing is isolated in its own schema/module and is intentionally listed separately.
  schema: ["./src/platform/db/schema.ts", "./src/modules/pricing/schema.ts"],
  out: "./drizzle",
  casing: "snake_case",
  schemaFilter: ["public", "pricing"],
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://kw:kw@localhost:5433/kw_main" },
  strict: false,
  verbose: false,
});
