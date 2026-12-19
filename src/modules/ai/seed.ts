import type { SeedModule } from "@/platform/seed-types";
import { aiBudgetSettings, aiModelPrices, aiTaskSettings } from "./schema";
import { DEFAULT_BUDGET, DEFAULT_PRICES, defaultPriceRow } from "./settings";
import { AI_TASKS, DEFAULT_MODEL } from "./types";

/** Price table, per-task model/effort defaults and the budget row. Idempotent. Owner: ENGINE. */
export const seed: SeedModule | null = {
  name: "ai",
  async run({ db, employeeIdByCode, log }) {
    const morgan = employeeIdByCode.get("EMP-001") ?? null;
    for (const p of DEFAULT_PRICES) {
      await db.insert(aiModelPrices).values({ ...defaultPriceRow(p), updatedBy: morgan }).onConflictDoNothing();
    }
    for (const t of AI_TASKS) {
      await db
        .insert(aiTaskSettings)
        .values({ taskKey: t.key, provider: "anthropic", model: DEFAULT_MODEL, effort: t.defaultEffort, maxOutputTokens: t.key === "reader" ? 16_000 : 32_000, updatedBy: morgan })
        .onConflictDoNothing();
    }
    await db
      .insert(aiBudgetSettings)
      .values({ id: "default", monthlyBudgetMicros: DEFAULT_BUDGET.monthlyBudgetMicros, perRunCapMicros: DEFAULT_BUDGET.perRunCapMicros, warnAtPercent: DEFAULT_BUDGET.warnAtPercent, updatedBy: morgan })
      .onConflictDoNothing();
    log(`ai: ${DEFAULT_PRICES.length} models priced, ${AI_TASKS.length} task settings, budget row`);
  },
};
