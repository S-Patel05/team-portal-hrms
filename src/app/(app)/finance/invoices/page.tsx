import Link from "next/link";
import { loadRegion } from "@/modules/settings/region";
import { forbidden } from "next/navigation";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { booksAsOfLabel } from "@/modules/finance/books-tz";
import { booksToday, booksZone } from "@/modules/finance/books-zone";
import { getLedgerLookups } from "@/modules/finance/ledger";
import { getInvoice, listInvoices, type InvoiceRow } from "@/modules/finance/receivables";
import { AGING_BUCKETS, AGING_LABEL } from "@/modules/finance/ledger-math";
import { InvoiceActions, NewInvoiceButton } from "@/modules/finance/components/ledger-client";
import { Amount, dateLabel, Figure, FigureStrip, FinanceTabs, InvoiceState, KIND_LABEL, baseMoney } from "@/modules/finance/components/ledger-ui";
import { FilterBar, FilterSelect } from "@/modules/finance/components/filter-bar";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

export const metadata = { title: "Invoices" };

const STATES = [
  { value: "unpaid", label: "Still owed" },
  { value: "overdue", label: "Overdue" },
  { value: "paid", label: "Paid" },
  { value: "written_off", label: "Written off" },
  { value: "void", label: "Cancelled" },
];

/** Money in from clients (FINX-03): one-off, milestone and retainer invoices, payments, write-offs and aging. */
export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const reportCurrency = (await loadRegion()).baseCurrency;
  const usd = baseMoney(reportCurrency);
  const actor = await requirePageActor();
  if (!can(actor, "finance.view")) forbidden();
  const sp = await searchParams;
  const asOf = await booksToday();
  const booksTz = await booksZone();
  const [all, lookups] = await Promise.all([listInvoices(actor, { asOf }), getLedgerLookups(actor)]);
  const canManage = can(actor, "finance.manage");
  const selected = sp.invoice && /^[0-9a-f-]{36}$/.test(sp.invoice) ? await getInvoice(actor, sp.invoice, asOf).catch(() => null) : null;
  let rows = all;
  if (sp.client) rows = rows.filter((r) => r.clientId === sp.client);
  if (sp.kind) rows = rows.filter((r) => r.kind === sp.kind);
  if (sp.state === "unpaid") rows = rows.filter((r) => r.balance > 0);
  else if (sp.state) rows = rows.filter((r) => r.state === sp.state);
  if (sp.q) rows = rows.filter((r) => `${r.number} ${r.title} ${r.clientName}`.toLowerCase().includes(sp.q!.toLowerCase()));
  const owed = all.filter((r) => r.balance > 0);
  const overdue = owed.filter((r) => r.state === "overdue");
  const sumUsd = (xs: InvoiceRow[]) => xs.reduce((s, r) => s + (r.balanceUsd ?? 0), 0);
  const year = asOf.slice(0, 4);
  const paidThisYear = all.filter((r) => r.lastPaidOn?.startsWith(year) && r.currency === reportCurrency).reduce((s, r) => s + r.paid, 0);
  const aging = AGING_BUCKETS.map((b) => ({ b, usd: owed.filter((r) => r.bucket === b).reduce((s, r) => s + (r.balanceUsd ?? 0), 0), n: owed.filter((r) => r.bucket === b).length }));
  const filtered = Boolean(sp.client || sp.kind || sp.state || sp.q);

  return (
    <div>
      <PageHeader
        title="Invoices"
        standfirst={owed.length ? `Clients owe ${usd(sumUsd(owed))} on ${owed.length} ${owed.length === 1 ? "invoice" : "invoices"}${overdue.length ? `; ${usd(sumUsd(overdue))} is overdue ${booksAsOfLabel(asOf, booksTz)}` : ""}. Super Admins get a reminder each week an invoice stays late.` : all.length ? "Every invoice is paid." : "No invoices yet. Create one when a client owes you money; payments received close it."}
        tools={canManage ? <NewInvoiceButton lookups={lookups} /> : undefined}
      />
      <FinanceTabs current="/finance/invoices" manage={can(actor, "finance.manage")} />

      <div className="space-y-5">
        <FigureStrip>
          <Figure label="Still owed" value={usd(sumUsd(owed), { compact: true })} note={`${owed.length} ${owed.length === 1 ? "invoice" : "invoices"}`} />
          <Figure label="Overdue" value={usd(sumUsd(overdue), { compact: true })} note={overdue.length ? `${overdue.length} late, oldest ${Math.max(...overdue.map((o) => o.daysLate))} days` : "None late"} tone={overdue.length ? "bad" : "good"} />
          <Figure label={`Received in ${year}`} value={usd(paidThisYear, { compact: true })} note={`${reportCurrency} invoices`} />
          <Figure label="Written off" value={usd(all.filter((r) => r.currency === reportCurrency).reduce((s, r) => s + r.writtenOff, 0), { compact: true })} note="Not expected any more" />
        </FigureStrip>

        <Section id="aging" title="How late the money is" description={`Open balances by how many days past their due date, in ${reportCurrency}.`} index={1}>
          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {aging.map(({ b, usd: v, n }) => (
              <li key={b}>
                <Link
                  href={`/finance/invoices?state=${b === "current" ? "unpaid" : "overdue"}`}
                  className={cn("block rounded-lg border px-3 py-2.5 transition-colors duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring fine:hover:bg-wash", b === "current" ? "border-line" : v > 0 ? (b === "1-30" ? "border-warn-dot/50 bg-wait-bg/50" : "border-bad-dot/50 bg-bad-bg/50") : "border-line")}
                >
                  <span className="block text-cell text-ink-muted">{AGING_LABEL[b]}</span>
                  <span className="tabular mt-0.5 block text-body font-semibold text-ink">{usd(v, { compact: true })}</span>
                  <span className="block text-cell text-ink-muted">
                    {n} {n === 1 ? "invoice" : "invoices"}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </Section>

        {selected && (
          <Section
            id="selected"
            title={`${selected.invoice.number} · ${selected.invoice.clientName}`}
            description={selected.invoice.title}
            actions={canManage ? <InvoiceActions i={selected.invoice} lookups={lookups} /> : undefined}
            index={2}
          >
            <div className="grid gap-5 md:grid-cols-2">
              <dl className="grid grid-cols-2 gap-3 text-cell">
                <div>
                  <dt className="text-ink-muted">Amount</dt>
                  <dd className="text-body font-semibold text-ink">
                    <Amount minor={selected.invoice.amount} currency={selected.invoice.currency} />
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Left to pay</dt>
                  <dd className="text-body font-semibold text-ink">
                    <Amount minor={selected.invoice.balance} currency={selected.invoice.currency} />
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Invoice date</dt>
                  <dd className="text-ink">{dateLabel(selected.invoice.issuedOn, { year: true })}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Due</dt>
                  <dd className="text-ink">{dateLabel(selected.invoice.dueOn, { year: true })}</dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-ink-muted">Status</dt>
                  <dd className="mt-0.5">
                    <InvoiceState state={selected.invoice.state} daysLate={selected.invoice.daysLate} />
                    {selected.invoice.writeOffReason && <span className="ml-2 text-ink-2">{selected.invoice.writeOffReason}</span>}
                  </dd>
                </div>
              </dl>
              <div>
                <h3 className="text-ui font-medium text-ink">Payments</h3>
                {selected.payments.length === 0 ? (
                  <p className="mt-1 text-cell text-ink-muted">No payment recorded yet.</p>
                ) : (
                  <Ledger>
                    {selected.payments.map((p) => (
                      <LedgerRow key={p.id} label={<span className={cn("text-ink", p.deleted && "line-through")}>{dateLabel(p.on, { year: true })}</span>} meta={`Into ${p.account}${p.deleted ? " · deleted" : ""}`} lines={2} value={<Amount minor={p.amount} currency={selected.invoice.currency} />} />
                    ))}
                  </Ledger>
                )}
              </div>
            </div>
          </Section>
        )}

        <FilterBar action="/finance/invoices" q={sp.q} clearHref="/finance/invoices" active={filtered} dates={false}>
          <FilterSelect name="state" label="Status" value={sp.state} options={STATES} all="Any status" />
          <FilterSelect name="client" label="Client" value={sp.client} options={lookups.clients.map((c) => ({ value: c.id, label: c.name }))} all="Any client" />
          <FilterSelect name="kind" label="Type" value={sp.kind} options={Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))} all="Any type" />
        </FilterBar>

        <Section id="list" title="All invoices" count={rows.length} contentClassName="p-0" index={3}>
          {rows.length === 0 ? (
            <div className="p-5">
              <EmptyState compact piece="upper" title={filtered ? "No invoice matches." : "No invoices yet."} description={filtered ? "Clear a filter to see more." : "Create one for a project or milestone; retainers invoice themselves each period."} />
            </div>
          ) : (
            <>
              <div className="max-md:hidden">
                <Table>
                  <caption className="sr-only">Invoices</caption>
                  <TableHeader>
                    <TableRow className="fine:hover:bg-transparent">
                      <TableHead className="pl-5">Invoice</TableHead>
                      <TableHead>Client</TableHead>
                      <TableHead>Due</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead className="text-right">Left to pay</TableHead>
                      <TableHead className="pr-5">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((i) => (
                      <TableRow key={i.id} className={cn(selected?.invoice.id === i.id && "bg-wash")}>
                        <TableCell className="max-w-0 w-[26%] pl-5">
                          <Link href={`/finance/invoices?invoice=${i.id}`} className="text-row font-medium text-ink fine:hover:underline">
                            {i.number}
                          </Link>
                          <p className="truncate text-cell text-ink-muted">
                            {KIND_LABEL[i.kind]} · {i.title}
                          </p>
                        </TableCell>
                        <TableCell className="max-w-0 w-[22%] text-cell text-ink-2">
                          <span className="block truncate">{i.clientName}</span>
                          {i.projectName && <span className="block truncate text-ink-muted">{i.projectName}</span>}
                        </TableCell>
                        <TableCell className="tabular text-cell whitespace-nowrap text-ink-2">{dateLabel(i.dueOn, { year: true })}</TableCell>
                        <TableCell>
                          <InvoiceState state={i.state} daysLate={i.daysLate} />
                        </TableCell>
                        <TableCell className="text-right text-cell text-ink-2">
                          <Amount minor={i.amount} currency={i.currency} />
                        </TableCell>
                        <TableCell className="text-right font-medium text-ink">{i.balance ? <Amount minor={i.balance} currency={i.currency} /> : <span className="text-ink-muted">—</span>}</TableCell>
                        <TableCell className="pr-5 text-right">{canManage && <InvoiceActions i={i} lookups={lookups} />}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <ul className="divide-y divide-line md:hidden">
                {rows.map((i) => (
                  <li key={i.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <Link href={`/finance/invoices?invoice=${i.id}`} className="text-row font-medium text-ink">
                          {i.clientName}
                        </Link>
                        <p className="text-cell text-ink-muted">
                          {i.number} · due {dateLabel(i.dueOn)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-body font-semibold text-ink">
                          <Amount minor={i.balance || i.amount} currency={i.currency} />
                        </p>
                        <InvoiceState state={i.state} daysLate={i.daysLate} />
                      </div>
                    </div>
                    {canManage && (
                      <div className="mt-2 flex justify-end">
                        <InvoiceActions i={i} lookups={lookups} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Section>
      </div>
    </div>
  );
}
