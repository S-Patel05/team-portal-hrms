import type { Db } from "./db/client";

/**
 * Seed contract. Each module may export `seed: SeedModule` from `src/modules/<m>/seed.ts`.
 * Seeds MUST be idempotent (upsert / on conflict do nothing / check-before-insert) and
 * run in a fixed order defined in `scripts/seed.ts`.
 */
export interface SeedContext {
  db: Db;
  /** Seeded employees by code (EMP-001 …) → employee id. */
  employeeIdByCode: Map<string, string>;
  /** Seeded employees by work email → employee id. */
  employeeIdByEmail: Map<string, string>;
  /** Seeded teams by slug → team id. */
  teamIdBySlug: Map<string, string>;
  now: Date;
  log: (msg: string) => void;
}

export interface SeedModule {
  name: string;
  run: (ctx: SeedContext) => Promise<void>;
}
