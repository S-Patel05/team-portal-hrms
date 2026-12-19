/**
 * The full seed (`pnpm db:seed`): Foundation base seed, then every module seed in registry
 * order, then the future-timestamp self-check. Idempotent.
 *
 * Seeding never sends email: everything runs inside `withNotificationEmailsDisabled`, so the
 * approvals, payroll runs and comments the module seeds create are stored with
 * `email_status = 'skipped'` and enqueue no `notifications.send-email` job. Seeded people
 * use example.com addresses (RFC 2606); a developer's SMTP credentials must still never mail them.
 */
import type { Db } from "../db/client";
import { withNotificationEmailsDisabled } from "../notifications/suppress";
import { moduleSeeds } from "../seed-registry";
import type { SeedContext } from "../seed-types";
import { seedBase } from "./base";
import { clampFutureTimestamps, futureTimestampReport } from "./clamp-future";

export function seedContext(db: Db, log: (m: string) => void = () => undefined): SeedContext {
  return { db, employeeIdByCode: new Map(), employeeIdByEmail: new Map(), teamIdBySlug: new Map(), now: new Date(), log };
}

export async function runSeeds(ctx: SeedContext, progress: (m: string) => void = () => undefined): Promise<void> {
  await withNotificationEmailsDisabled("seed", async () => {
    progress("Seeding base data…");
    await seedBase(ctx.db, ctx);
    for (const s of moduleSeeds) {
      if (!s) continue;
      progress(`Seeding module ${s.name}…`);
      await s.run(ctx);
    }
  });
  // Seeds use fixed dates: nothing may be dated after the seed itself.
  const { clamped, refused } = await clampFutureTimestamps(ctx.db);
  if (clamped) ctx.log(`clamped ${clamped} future timestamp(s) to the seed time`);
  const future = await futureTimestampReport(ctx.db);
  if (future.length) {
    throw new Error(`Seed self-check failed: rows dated in the future (append-only: ${refused.join(", ") || "none"}): ${future.join("; ")}`);
  }
}
