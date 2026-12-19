import Link from "next/link";
import { loadRegion } from "@/modules/settings/region";
import { forbidden } from "next/navigation";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { booksToday } from "@/modules/finance/books-zone";
import { getLedgerLookups } from "@/modules/finance/ledger";
import { listRetainers } from "@/modules/finance/receivables";
import { CADENCE_LABEL } from "@/modules/finance/ledger-math";
import { NewRetainerButton, RetainerActions } from "@/modules/finance/components/ledger-client";
import { dateLabel, Figure, FigureStrip, FinanceTabs, fmt, baseMoney } from "@/modules/finance/components/ledger-ui";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { StatusBadge } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";

export const metadata = { title: "Retainers" };

const STATUS = { active: { word: "Active", tone: "ok" }, paused: { word: "Paused", tone: "muted" }, ended: { word: "Ended", tone: "muted" } } as const;

/** Retainers (FINX-04): amount and cadence per client, automatic invoices, renewal alerts and monthly recurring revenue. */
export default async function RetainersPage() {
  const reportCurrency = (await loadRegion()).baseCurrency;
  const usd = baseMoney(reportCurrency);
  const actor = await requirePageActor();
  if (!can(actor, "finance.view")) forbidden();
  const asOf = await booksToday();
  const [rows, lookups] = await Promise.all([listRetainers(actor, asOf), getLedgerLookups(actor)]);
  const canManage = can(actor, "finance.manage");
  const active = rows.filter((r) => r.status === "active");
  const mrr = active.reduce((s, r) => s + (r.monthlyUsd ?? 0), 0);
  const renewing = rows.filter((r) => r.renewalDue);
  const unpaid = rows.reduce((s, r) => s + (r.currency === reportCurrency ? r.unpaid : 0), 0);
  const next = active.map((r) => r.nextInvoiceOn).filter((d): d is string => Boolean(d)).sort()[0];

  return (
    <div>
      <PageHeader
        title="Retainers"
        standfirst={active.length ? `${usd(mrr)} a month from ${active.length} active ${active.length === 1 ? "retainer" : "retainers"}. Each period's invoice is created automatically on its first day${next ? `; the next one is on ${dateLabel(next, { weekday: true })}` : ""}.` : "Add a client's retainer once; an invoice is created at the start of every period."}
        tools={canManage ? <NewRetainerButton lookups={lookups} /> : undefined}
      />
      <FinanceTabs current="/finance/retainers" manage={can(actor, "finance.manage")} />
      <div className="space-y-5">
        <FigureStrip>
          <Figure label="Monthly recurring revenue" value={usd(mrr, { compact: true })} note="Active retainers, in USD" />
          <Figure label="A year at this rate" value={usd(mrr * 12, { compact: true })} />
          <Figure label="Retainer invoices unpaid" value={usd(unpaid, { compact: true })} tone={unpaid ? "wait" : "good"} note={unpaid ? "See Invoices" : "All paid"} />
          <Figure label="Up for renewal" value={String(renewing.length)} tone={renewing.length ? "wait" : "default"} note={renewing.length ? renewing.map((r) => r.clientName).join(", ") : "None in their notice period"} />
        </FigureStrip>
        {rows.length === 0 ? (
          <EmptyState piece="upper" title="No retainers yet." description="A retainer bills a client the same amount every month, quarter or year until it ends." />
        ) : (
          <ul className="space-y-4">
            {rows.map((r) => {
              const share = mrr ? Math.round(((r.monthlyUsd ?? 0) / mrr) * 100) : 0;
              return (
                <li key={r.id} className={cn("slab px-5 py-4", r.status !== "active" && "opacity-90")}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="kw-sub text-ink">{r.clientName}</h2>
                      <p className="text-cell text-ink-muted">
                        {r.title}
                        {r.projectName ? ` · ${r.projectName}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {r.renewalDue && <StatusBadge tone="wait" size="sm">{r.renewsInDays !== null && r.renewsInDays < 0 ? "Ended, not renewed" : `Ends in ${r.renewsInDays} days`}</StatusBadge>}
                      <StatusBadge tone={STATUS[r.status].tone} size="sm">
                        {STATUS[r.status].word}
                      </StatusBadge>
                    </div>
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-cell sm:grid-cols-5">
                    <div>
                      <dt className="text-ink-muted">{CADENCE_LABEL[r.cadence]}</dt>
                      <dd className="tabular text-body font-semibold text-ink">{fmt(r.amount, r.currency)}</dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Per month</dt>
                      <dd className="tabular text-ink">
                        {fmt(r.monthly, r.currency)}
                        {r.status === "active" && mrr ? <span className="text-ink-muted"> · {share}% of MRR</span> : null}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Runs</dt>
                      <dd className="text-ink">
                        {dateLabel(r.startOn, { year: true })} to {r.endOn ? dateLabel(r.endOn, { year: true }) : "no end date"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Next invoice</dt>
                      <dd className="text-ink">{r.nextInvoiceOn ? dateLabel(r.nextInvoiceOn, { weekday: true }) : r.status === "paused" ? "Paused" : "None"}</dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Invoices</dt>
                      <dd className="text-ink">
                        <Link href={`/finance/invoices?client=${r.clientId}&kind=retainer`} className="underline-offset-4 fine:hover:underline">
                          {r.invoices} sent
                        </Link>
                        {r.unpaid ? <span className="text-wait-ink"> · {fmt(r.unpaid, r.currency)} unpaid</span> : null}
                      </dd>
                    </div>
                  </dl>
                  {canManage && (
                    <div className="mt-4 flex justify-end border-t border-line pt-3">
                      <RetainerActions r={r} lookups={lookups} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
