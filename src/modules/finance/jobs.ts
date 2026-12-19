import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";
import { ORG_TIMEZONE } from "@/platform/jobs/types";

/** Module "finance" background jobs (registered by the worker). Owner: PAYROLL. */
export const jobs: JobDefinition[] = [
  {
    name: "finance.recurring-expenses",
    /** Daily: record recurring expenses that fell due this month (idempotent per template + month). */
    schedule: { cron: "20 6 * * *", tz: ORG_TIMEZONE },
    async handler() {
      const [{ generateRecurringExpenses }, { systemActor }] = await Promise.all([import("./service"), import("@/platform/authz/system")]);
      await generateRecurringExpenses(systemActor());
    },
    retryLimit: 3,
    retryDelaySeconds: 300,
  },
  {
    name: "finance.retainer-invoices",
    /**
     * Daily (FINX-04): create each active retainer's invoice for every period that has started,
     * idempotent on (retainer, period start), then send renewal alerts and overdue reminders to
     * Super Admins, and post expenses and payroll movements into the cash book.
     */
    schedule: { cron: "35 6 * * *", tz: ORG_TIMEZONE },
    async handler() {
      const [{ generateRetainerInvoices, sendFinanceReminders }, { syncLedgerSources }, { systemActor }] = await Promise.all([import("./receivables"), import("./ledger"), import("@/platform/authz/system")]);
      const actor = systemActor();
      await syncLedgerSources(undefined, { force: true });
      await generateRetainerInvoices(actor);
      await sendFinanceReminders(actor);
    },
    retryLimit: 3,
    retryDelaySeconds: 300,
  },
];
export const subscribers: EventSubscriber[] = [];
