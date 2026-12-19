/**
 * Background worker: `pnpm worker` (KW_PROCESS=worker). Owns pg-boss consumers, cron
 * schedules, the outbox dispatcher, and is the ONLY process allowed to decrypt vault
 * secrets and run LLM calls / Chromium rendering.
 */
import { Client } from "pg";
import { env } from "@/platform/env";
import { logger } from "@/platform/logger";
import { closeDb } from "@/platform/db/client";
import { assertProductionDatabaseRoles } from "@/platform/db/startup";
import { dispatchOutbox } from "@/platform/outbox";
import { bossSink, createBoss, registerAll, subscriberQueue } from "@/platform/jobs/boss";
import { allJobs, allSubscribers } from "./registry";
import { loadRegion } from "@/modules/settings/region";
import { DEFAULT_REGION } from "@/platform/region";

process.env.KW_PROCESS = process.env.KW_PROCESS ?? "worker";

async function main() {
  // PROP-04: in production the worker refuses to run on a role that can read pricing.
  await assertProductionDatabaseRoles();
  const boss = createBoss();
  await boss.start();
  // Daily jobs run in the company's primary time zone (company settings; restart the worker after changing it).
  const region = await loadRegion().catch(() => DEFAULT_REGION);
  await registerAll(boss, allJobs, allSubscribers, { orgTimezone: region.defaultTimezone });
  const known = new Set([...allJobs.map((j) => j.name), ...allSubscribers.map(subscriberQueue)]);
  const sink = bossSink(boss, allSubscribers, known);

  let running = false;
  let again = false;
  const drain = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        while ((await dispatchOutbox(sink)) > 0) {
          /* keep draining */
        }
      } while (again);
    } catch (err) {
      logger.error({ err }, "outbox drain failed");
    } finally {
      running = false;
    }
  };

  // LISTEN for new outbox rows; poll as a fallback (and for delayed rows becoming due).
  const listener = new Client({ connectionString: env().DATABASE_URL, application_name: "portal-worker-outbox" });
  await listener.connect();
  await listener.query("LISTEN kw_outbox");
  listener.on("notification", () => void drain());
  listener.on("error", (err) => logger.error({ err }, "outbox listener error"));
  const poll = setInterval(() => void drain(), 2_000);
  await drain();

  logger.info({ jobs: allJobs.length, subscribers: allSubscribers.length }, "worker started");

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "worker stopping");
    clearInterval(poll);
    await listener.end().catch(() => undefined);
    await boss.stop({ graceful: true, timeout: 20_000 }).catch(() => undefined);
    // Shared headless Chrome used by the PDF render service (payroll slips, exports).
    await import("@/modules/render/service").then((m) => m.closeRenderer()).catch(() => undefined);
    await import("@/platform/email/transport").then((m) => m.closeSmtpTransport()).catch(() => undefined);
    await closeDb().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  logger.fatal({ err }, "worker crashed");
  process.exit(1);
});
