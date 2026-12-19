import { lt } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { ORG_TIMEZONE, defineJob, type JobDefinition } from "@/platform/jobs/types";
import { pruneOutbox } from "@/platform/outbox";
import { verifications } from "@/modules/identity/schema";

/** Platform housekeeping jobs. */
export const platformJobs: JobDefinition[] = [
  defineJob({
    name: "platform.housekeeping",
    schedule: { cron: "17 3 * * *", tz: ORG_TIMEZONE },
    async handler() {
      await pruneOutbox(14);
      await db.delete(verifications).where(lt(verifications.expiresAt, new Date()));
    },
  }),
];
