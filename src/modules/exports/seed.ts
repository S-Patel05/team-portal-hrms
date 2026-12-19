import type { SeedModule } from "@/platform/seed-types";

/** Module "exports" idempotent seed (run by `pnpm db:seed` in a fixed order). Owner: EXPORTS. */
export const seed: SeedModule | null = null;
