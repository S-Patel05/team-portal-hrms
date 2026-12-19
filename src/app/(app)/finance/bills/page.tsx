import Link from "next/link";
import { forbidden } from "next/navigation";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { booksAsOfLabel } from "@/modules/finance/books-tz";
import { booksToday, booksZone } from "@/modules/finance/books-zone";
import { getLedgerLookups } from "@/modules/finance/ledger";
import { listBills, upcomingRecurringCosts } from "@/modules/finance/receivables";
import { BillActions, NewBillButton } from "@/modules/finance/components/ledger-client";
import { Amount, dateLabel, FinanceTabs } from "@/modules/finance/components/ledger-ui";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatusBadge } from "@/components/shell/status-badge";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Bills" };

/** Money out that is owed (FINX-05): bills with due dates, recurring costs on their day, and what was paid. */
export default async function BillsPage() {
  const actor = await requirePageActor();
  if (!can(actor, "finance.view")) forbidden();
  const asOf = await booksToday();
  const booksTz = await booksZone();
  const [bills, recurring, lookups] = await Promise.all([listBills(actor, asOf), upcomingRecurringCosts(actor, asOf, 45), getLedgerLookups(actor)]);
  const canManage = can(actor, "finance.manage");
  const open = bills.filter((b) => b.status === "open");
  const overdue = open.filter((b) => b.overdue);
  const done = bills.filter((b) => b.status !== "open").slice(0, 20);
  const totals = [...new Set(open.map((b) => b.currency))].map((c) => `${c} ${(open.filter((b) => b.currency === c).reduce((s, b) => s + b.amount - b.paid, 0) / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`);

  return (
    <div>
      <PageHeader
        title="Bills"
        standfirst={open.length ? `${open.length} unpaid ${open.length === 1 ? "bill" : "bills"} (${totals.join(" and ")})${overdue.length ? `, ${overdue.length} past the due date` : ""}, ${booksAsOfLabel(asOf, booksTz)}. Paying one records the money out of the account you choose.` : "No unpaid bills. Add one when an invoice from a vendor or contractor arrives."}
        tools={canManage ? <NewBillButton lookups={lookups} /> : undefined}
      />
      <FinanceTabs current="/finance/bills" manage={can(actor, "finance.manage")} />
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] xl:items-start">
        <div className="space-y-5">
          <Section id="open" title="To pay" count={open.length} index={1}>
            {open.length === 0 ? (
              <EmptyState compact piece="upper" title="Nothing to pay." description="Contractor invoices, tax filings and annual renewals go here with their due date." />
            ) : (
              <Ledger>
                {open.map((b) => (
                  <LedgerRow
                    key={b.id}
                    lines={2}
                    label={<span className="font-medium text-ink">{b.payee}</span>}
                    meta={`${b.description} · ${b.categoryName} · ${b.overdue ? `was due ${dateLabel(b.dueOn)}` : b.dueInDays === 0 ? "due today" : `due ${dateLabel(b.dueOn, { weekday: true })}, in ${b.dueInDays} days`}`}
                    state={b.overdue ? <StatusBadge tone="bad" size="sm">{-b.dueInDays} days late</StatusBadge> : b.dueInDays <= 7 ? <StatusBadge tone="wait" size="sm">This week</StatusBadge> : undefined}
                    value={<Amount minor={b.amount - b.paid} currency={b.currency} strong />}
                    action={canManage ? <BillActions b={b} lookups={lookups} /> : undefined}
                  />
                ))}
              </Ledger>
            )}
          </Section>
          <Section id="done" title="Paid and cancelled" count={done.length} index={3}>
            {done.length === 0 ? (
              <p className="text-body text-ink-muted">Nothing paid through Bills yet.</p>
            ) : (
              <Ledger>
                {done.map((b) => (
                  <LedgerRow
                    key={b.id}
                    lines={2}
                    label={<span className="text-ink">{b.payee}</span>}
                    meta={`${b.description} · ${b.status === "paid" ? `paid ${dateLabel(b.paidOn, { year: true })}` : "cancelled"}`}
                    state={<StatusBadge tone={b.status === "paid" ? "ok" : "muted"} size="sm">{b.status === "paid" ? "Paid" : "Cancelled"}</StatusBadge>}
                    value={<Amount minor={b.amount} currency={b.currency} className="text-ink-2" />}
                  />
                ))}
              </Ledger>
            )}
          </Section>
        </div>
        <Section
          id="recurring"
          title="Recurring costs coming up"
          description="Subscriptions, rent and fixed costs from Expenses, recorded automatically on their day."
          actions={
            <Button asChild size="sm" variant="quiet">
              <Link href="/finance/recurring">Manage</Link>
            </Button>
          }
          index={2}
        >
          {recurring.length === 0 ? (
            <p className="text-body text-ink-muted">No recurring cost in the next 45 days.</p>
          ) : (
            <Ledger>
              {recurring.map((r) => (
                <LedgerRow key={r.id} lines={2} label={<span className="text-ink">{r.vendorName ?? r.description}</span>} meta={`${r.description} · ${dateLabel(r.dueOn, { weekday: true })}`} value={<Amount minor={r.amount} currency={r.currency} />} />
              ))}
            </Ledger>
          )}
        </Section>
      </div>
    </div>
  );
}
