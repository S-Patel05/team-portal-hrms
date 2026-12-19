import { and, eq, isNull } from "drizzle-orm";
import type { SeedModule } from "@/platform/seed-types";
import { companySettings } from "./schema";

/** Company profile details from COMPANY-PROFILE.md (idempotent: only fills blanks). Owner: PEOPLE. */
export const seed: SeedModule = {
  name: "settings (PEOPLE)",
  async run({ db, log }) {
    await db
      .update(companySettings)
      .set({ tagline: "Custom software, automation, and AI for established US businesses" })
      .where(and(eq(companySettings.id, "company"), isNull(companySettings.tagline)));
    log("settings: company tagline");
  },
};
