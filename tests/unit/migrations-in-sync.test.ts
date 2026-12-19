/**
 * The generated migrations (drizzle/) describe the whole Drizzle schema: `pnpm db:generate` would
 * produce nothing. Production builds its database with `pnpm db:migrate` (drizzle/ only), while
 * tests use `pushSchema`, so a table added without a migration passes every other test and then
 * fails in production ("relation does not exist"). This is the CI check that catches it.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("drizzle/ migrations match the schema", () => {
  it("generating a migration from the last snapshot yields no statements", async () => {
    const root = path.resolve(import.meta.dirname, "../..");
    const journal = JSON.parse(readFileSync(path.join(root, "drizzle/meta/_journal.json"), "utf8")) as { entries: { idx: number; tag: string }[] };
    const last = journal.entries.at(-1)!;
    const snapshotFile = path.join(root, "drizzle/meta", `${String(last.idx).padStart(4, "0")}_snapshot.json`);
    const prev = JSON.parse(readFileSync(snapshotFile, "utf8"));

    const { generateDrizzleJson, generateMigration } = await import("drizzle-kit/api");
    const schema = await import("@/platform/db/schema");
    const pricing = await import("@/modules/pricing/schema");
    const cur = generateDrizzleJson({ ...schema, ...pricing } as Record<string, unknown>, prev.id, ["public", "pricing"], "snake_case");
    const statements = await generateMigration(prev, cur);
    expect(statements, `schema changes without a migration after ${last.tag}: run pnpm db:generate`).toEqual([]);
  }, 60_000);
});
