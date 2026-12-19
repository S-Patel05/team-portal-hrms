import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { Check, ChevronDown, CircleAlert, FileCheck2, Hourglass, MessageSquareText, Wallet } from "lucide-react";
import type { MySlipDTO } from "../slips";
import { formatDays } from "../calc";
import { AreaTile } from "@/components/shell/area-tile";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { cn } from "@/lib/utils";
import { fmtMoneyCode } from "@/platform/money/display";
import { money, type Money, currencyInfo, type Currency } from "@/platform/money";
import { isoWeekdayLabel, monthOnly, moneyCode } from "./format";

/**
 * My salary (SURFACE-GUIDE §10): one hero sentence about the latest slip, the slip itself on a light
 * sheet in every mode, then the month list and the transfer with its proof. Presentation only: every
 * figure comes from the published slip snapshot and the recorded transfer.
 */

export type SlipState = "waiting" | "received" | "problem" | "replied" | "unpaid";

/** Where a slip's transfer stands. */
export function slipState(s: MySlipDTO): SlipState {
  if (!s.transfer) return "unpaid";
  const acks = s.transfer.acks;
  if (acks.some((a) => a.kind === "received")) return "received";
  if (acks.some((a) => a.kind === "discrepancy" && !a.resolvedAt)) return "problem";
  if (acks.some((a) => a.kind === "discrepancy")) return "replied";
  return "waiting";
}

/** The badge words for each state (tint + icon + adjective, DIRECTION-V3 §4.4). */
export const SLIP_STATE: Record<SlipState, { word: string; tone: "ok" | "wait" | "bad" | "info" | "neutral" }> = {
  waiting: { word: "Waiting for you", tone: "wait" },
  received: { word: "Received", tone: "ok" },
  problem: { word: "Problem reported", tone: "bad" },
  replied: { word: "Payroll replied", tone: "info" },
  unpaid: { word: "Transfer on its way", tone: "neutral" },
};

/** How the money travelled, in words a first-time reader knows. */
const RAIL_WORDS: Record<string, string> = {
  bank_transfer: "online bank transfer",
  instant: "instant payment",
  wire: "wire transfer",
  money_transfer: "money transfer service",
  cash: "cash",
  cheque: "cheque",
  other: "transfer",
};
export const railWords = (rail: string) => RAIL_WORDS[rail] ?? rail;

/** Slip amounts in the slip's own currency (the run's base currency). */
const amountIn = (currency: Currency) => (minor: number) => fmtMoneyCode(money(minor, currency));
const signedIn = (currency: Currency) => (minor: number) => `${minor > 0 ? "+" : minor < 0 ? "−" : ""}${amountIn(currency)(Math.abs(minor))}`;

/* ------------------------------------------------------------------ hero */

/**
 * The page's one tinted zone: the situation as one sentence (25px voice face), one support line and,
 * only while a transfer waits on the person, the one filled action. Never repeats the slip's figures
 * except the two the person must check against their bank.
 */
export function SalaryHero({ slip, firstName, actions }: { slip: MySlipDTO; firstName: string; actions?: ReactNode }) {
  const state = slipState(slip);
  const month = monthOnly(slip.periodLabel);
  const t = slip.transfer;
  const bank = slip.sheet.employee.bankName ? `Your ${slip.sheet.employee.bankName} account${slip.sheet.employee.accountMasked ? ` ending ${slip.sheet.employee.accountMasked.replace(/[^0-9]/g, "")}` : ""}` : "Your bank account";
  const open = t?.acks.find((a) => a.kind === "discrepancy" && !a.resolvedAt);
  const replied = t?.acks.filter((a) => a.kind === "discrepancy" && a.resolvedAt).at(-1);

  const copy: Record<SlipState, { icon: typeof Wallet; sentence: string; support: ReactNode }> = {
    waiting: {
      icon: Wallet,
      sentence: `Did your ${month} salary arrive?`,
      support: t ? (
        <>
          We sent <strong className="font-semibold text-ink">{fmtMoneyCode(slip.net)}</strong> on {isoWeekdayLabel(t.transferredOn)}. {bank} should show{" "}
          <strong className="tabular font-semibold text-ink">{moneyCode(t.pkr)}</strong>.
        </>
      ) : null,
    },
    received: {
      icon: FileCheck2,
      sentence: `Thanks, ${firstName}. ${month} is all done.`,
      support: t ? `You confirmed ${moneyCode(t.pkr)} reached your bank. Your slip is below whenever you need it.` : null,
    },
    problem: {
      icon: CircleAlert,
      sentence: `Payroll is looking into your ${month} transfer.`,
      support: open?.message ? <>You wrote: “{open.message}” You will get a reply here and in your Inbox.</> : "You will get a reply here and in your Inbox.",
    },
    replied: {
      icon: MessageSquareText,
      sentence: `Payroll replied about your ${month} transfer.`,
      support: replied?.resolution ? <>“{replied.resolution}” If it now looks right, tell us it arrived.</> : "Read the reply below. If it now looks right, tell us it arrived.",
    },
    unpaid: {
      icon: Hourglass,
      sentence: `Your ${month} salary slip is ready.`,
      support: "The transfer to your bank is on its way. We will ask you to confirm it once it is sent.",
    },
  };
  const c = copy[state];
  return (
    <section aria-labelledby="salary-hero" className="kw-hero kw-settle overflow-hidden" style={{ "--i": 1 } as CSSProperties}>
      <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:gap-5 md:p-7">
        <AreaTile icon={c.icon} hue="lime" size="lg" className="bg-surface" />
        <div className="min-w-0 flex-1">
          <h2 id="salary-hero" className="kw-hero-sentence text-ink">
            {c.sentence}
          </h2>
          {c.support && <p className="mt-2 max-w-[62ch] text-body text-ink-2">{c.support}</p>}
          {actions && <div className="mt-5">{actions}</div>}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ the slip (light sheet) */

/** Light-sheet accent: the light-mode action orange, fixed so a document reads the same in every mode. */
const SHEET_VARS = { "--slip-accent": "#c43e01", "--slip-tint": "#faf6f2", "--slip-tint-line": "#e8dfd6" } as CSSProperties;

function SheetLines({ title, lines, total, totalLabel, sign, currency }: { title: string; lines: { code: string; label: string; amount: number }[]; total: number; totalLabel: string; sign?: "−"; currency: Currency }) {
  const usd = amountIn(currency);
  const shown = lines.filter((l) => l.amount !== 0);
  return (
    <details open className="group/lines min-w-0 border-t border-sheet-line pt-3">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-[10px] text-sheet-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2 text-ui font-semibold">
          <ChevronDown aria-hidden className="size-4 text-sheet-muted transition-transform duration-(--dur-hover) ease-out -rotate-90 group-open/lines:rotate-0" />
          {title}
        </span>
        <span className="tabular text-ui font-semibold">
          {sign && total !== 0 ? `${sign} ` : ""}
          {usd(total)}
        </span>
      </summary>
      <table className="mt-1 w-full text-ui">
        <caption className="sr-only">{title}</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">Line</th>
            <th scope="col">Amount</th>
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 ? (
            <tr>
              <td className="py-1.5 pl-6 text-sheet-muted">Nothing this month</td>
              <td className="tabular py-1.5 pl-3 text-right whitespace-nowrap text-sheet-muted">{usd(0)}</td>
            </tr>
          ) : (
            shown.map((l) => (
              <tr key={l.code}>
                <td className="py-1.5 pl-6 font-normal text-sheet-ink">{l.label}</td>
                <td className="tabular py-1.5 pl-3 text-right whitespace-nowrap text-sheet-ink">{usd(l.amount)}</td>
              </tr>
            ))
          )}
          <tr className="sr-only">
            <th scope="row">{totalLabel}</th>
            <td>{usd(total)}</td>
          </tr>
        </tbody>
      </table>
    </details>
  );
}

/** A pay line's name without its internal code: "Unpaid Leave (LOP) Deduction" → "Unpaid Leave". */
function plainLine(label: string): string {
  const s = label
    .replace(/\s*\([A-Z0-9]{2,}\)/g, "")
    .replace(/\s+deduction$/i, "")
    .trim();
  return s || label;
}

/**
 * What changed against the month before, said as what happened this month (salary slip wording): a
 * deduction that only last month had reads "Unpaid leave: nothing taken off this month (USD 74.32 last
 * month)", never as "−USD 74.32", which looks like money taken off now.
 */
function changesFromLast(slip: MySlipDTO, prev: MySlipDTO | undefined): { key: string; text: string; up: boolean }[] | null {
  const usd = amountIn(slip.net.currency);
  if (!prev) return null;
  const byCode = (arr: { code: string; label: string; amount: number }[]) => new Map(arr.map((l) => [l.code, l]));
  const out: { key: string; text: string; up: boolean }[] = [];
  for (const [kind, now, before] of [
    ["e", slip.sheet.earnings, prev.sheet.earnings],
    ["d", slip.sheet.deductions, prev.sheet.deductions],
  ] as const) {
    const b = byCode(before);
    const seen = new Set<string>();
    for (const l of now) {
      seen.add(l.code);
      const diff = l.amount - (b.get(l.code)?.amount ?? 0);
      if (diff === 0) continue;
      const was = b.get(l.code)?.amount ?? 0;
      const name = plainLine(l.label);
      const text =
        kind === "e"
          ? `${name}: ${usd(Math.abs(diff))} ${diff > 0 ? "more" : "less"} than ${prev.periodLabel.split(" ")[0]}`
          : l.amount === 0
            ? `${name}: nothing taken off this month (${usd(was)} in ${prev.periodLabel.split(" ")[0]})`
            : was === 0
            ? `${name}: ${usd(l.amount)} taken off this month`
            : `${name}: ${usd(Math.abs(diff))} ${diff > 0 ? "more" : "less"} taken off than ${prev.periodLabel.split(" ")[0]}`;
      out.push({ key: `${kind}-${l.code}`, text, up: kind === "e" ? diff > 0 : diff < 0 });
    }
    for (const l of before) {
      if (seen.has(l.code) || l.amount === 0) continue;
      const name = plainLine(l.label);
      const text = kind === "e" ? `${name}: none this month (${usd(l.amount)} in ${prev.periodLabel.split(" ")[0]})` : `${name}: nothing taken off this month (${usd(l.amount)} in ${prev.periodLabel.split(" ")[0]})`;
      out.push({ key: `${kind}-${l.code}`, text, up: kind === "d" });
    }
  }
  return out.slice(0, 6);
}

export function SlipSheet({ slip, previous, timeZone, toolbar, companyName }: { slip: MySlipDTO; previous?: MySlipDTO; timeZone: string; toolbar?: ReactNode; companyName?: string }) {
  const signedUsd = signedIn(slip.net.currency);
  const usd = amountIn(slip.net.currency);
  const t = slip.transfer;
  const changes = changesFromLast(slip, previous);
  const netDelta = previous ? slip.net.amount - previous.net.amount : null;
  const ytd = slip.sheet.show.ytd ? slip.sheet.ytd : null;
  const att = slip.sheet.show.attendance ? slip.sheet.attendance : null;
  const taxThisMonth = slip.sheet.deductions.find((d) => d.code === "income_tax")?.amount ?? 0;

  return (
    <article aria-labelledby="slip-title" data-slot="sheet" className="sheet kw-settle kw-settle--sheet px-5 py-6 sm:px-8 sm:py-8 lg:px-10" style={{ ...SHEET_VARS, "--i": 2 } as CSSProperties}>
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          {companyName && <p className="mb-4 text-ui font-semibold text-sheet-ink">{companyName}</p>}
          <h2 id="slip-title" className="kw-head text-sheet-ink">
            {slip.periodLabel} salary slip
          </h2>
          <p className="mt-1 text-meta text-sheet-muted">
            Paid {isoWeekdayLabel(slip.payDate)} · issued <DateTimeText value={slip.issuedAt} timeZone={timeZone} format="date" />
          </p>
        </div>
        <dl className="text-right text-meta">
          <dt className="text-sheet-muted">Slip number</dt>
          <dd className="tabular mt-0.5 text-meta text-sheet-ink">{slip.payslipNo}</dd>
        </dl>
      </header>

      {toolbar && <div className="mt-4 flex flex-wrap items-center gap-2">{toolbar}</div>}

      {slip.supersededBy && (
        <p className="mt-5 rounded-[12px] border border-sheet-line px-4 py-3 text-ui text-sheet-ink">
          <strong className="font-semibold">Replaced by {slip.supersededBy}.</strong> The newer slip is the one that counts.
        </p>
      )}
      {slip.revision > 0 && slip.correctionReason && (
        <p className="mt-5 rounded-[12px] border border-[var(--slip-tint-line)] bg-[var(--slip-tint)] px-4 py-3 text-ui text-sheet-ink">
          <strong className="font-semibold">Corrected slip.</strong> {slip.correctionReason}
        </p>
      )}

      <section aria-labelledby="takehome" className="mt-6 rounded-[16px] border border-[var(--slip-tint-line)] bg-[var(--slip-tint)] px-5 py-5 sm:px-6">
        <h3 id="takehome" className="text-ui font-semibold text-[var(--slip-accent)]">
          Take-home pay
        </h3>
        <p className="kw-figure mt-1 text-sheet-ink">{fmtMoneyCode(slip.net)}</p>
        {t && slip.sheet.show.pkrReference && (
          <p className="mt-2 text-body text-sheet-ink">
            ≈ <span className="tabular font-semibold">{moneyCode(t.pkr)}</span>
            {t.pkr.currency !== slip.net.currency ? (
              <>
                {" "}
                at <span className="tabular">{Number(t.rate).toFixed(2)}</span> {t.pkr.currency} per {slip.net.currency}
              </>
            ) : null}{" "}
            · paid by {railWords(t.rail)} on {isoWeekdayLabel(t.transferredOn)}
          </p>
        )}
        <p className="mt-2 text-meta text-sheet-muted">In words: {slip.sheet.netInWords}</p>
        {changes && (
          <div className="mt-4 border-t border-[var(--slip-tint-line)] pt-3">
            <p className="text-meta font-semibold text-sheet-ink">
              {netDelta === 0 && changes.length === 0 ? `Same as ${previous!.periodLabel}.` : `Changes from ${previous!.periodLabel}`}
              {netDelta !== null && netDelta !== 0 && <span className="font-normal text-sheet-muted"> · take-home {signedUsd(netDelta)}</span>}
            </p>
            {changes.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {changes.map((ch) => (
                  <li key={ch.key} className="tabular inline-flex min-h-7 items-center rounded-full border border-sheet-line bg-sheet px-2.5 text-meta text-sheet-ink">
                    {ch.text}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <div className="mt-6 grid gap-x-8 gap-y-2 md:grid-cols-2">
        <SheetLines title="Earnings" lines={slip.sheet.earnings} total={slip.gross.amount} totalLabel="Total before deductions" currency={slip.net.currency} />
        <SheetLines title="Deductions" lines={slip.sheet.deductions} total={slip.deductions.amount} totalLabel="Total deductions" sign="−" currency={slip.net.currency} />
      </div>
      <p className="tabular mt-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t-2 border-sheet-ink pt-3 text-ui text-sheet-ink">
        <span>
          {usd(slip.gross.amount)} before deductions − {usd(slip.deductions.amount)} deductions
        </span>
        <span className="font-semibold">= {fmtMoneyCode(slip.net)} take-home</span>
      </p>

      {(ytd || att) && (
        <div className="mt-8 grid gap-8 md:grid-cols-2">
          {ytd && (
            <section aria-labelledby="ytd-title" className="min-w-0">
              <h3 id="ytd-title" className="kw-sub text-sheet-ink">
                This month and {ytd.year} so far
              </h3>
              <table className="mt-2 w-full text-ui">
                <thead>
                  <tr className="text-meta text-sheet-muted">
                    <th scope="col" className="py-1.5 text-left font-semibold">
                      <span className="sr-only">Figure</span>
                    </th>
                    <th scope="col" className="py-1.5 text-right font-semibold">
                      This month
                    </th>
                    <th scope="col" className="py-1.5 text-right font-semibold">
                      Year to date
                    </th>
                  </tr>
                </thead>
                <tbody className="text-sheet-ink">
                  {(
                    [
                      ["Before deductions", slip.gross.amount, ytd.gross],
                      ["Deductions", slip.deductions.amount, ytd.deductions],
                      ["Income tax withheld", taxThisMonth, ytd.tax],
                      ["Take-home", slip.net.amount, ytd.net],
                    ] as const
                  ).map(([label, now, total]) => (
                    <tr key={label} className="border-t border-sheet-line">
                      <th scope="row" className={cn("py-2 text-left font-normal", label === "Take-home" && "font-semibold")}>
                        {label}
                      </th>
                      <td className={cn("tabular py-2 pl-3 text-right whitespace-nowrap", label === "Take-home" && "font-semibold")}>{usd(now)}</td>
                      <td className={cn("tabular py-2 pl-3 text-right whitespace-nowrap", label === "Take-home" && "font-semibold")}>{usd(total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {att && (
            <section aria-labelledby="att-title" className="min-w-0">
              <h3 id="att-title" className="kw-sub text-sheet-ink">
                Days this month
              </h3>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 text-ui text-sheet-ink">
                {(
                  [
                    ["Working days", String(att.workingDays)],
                    ["Days paid", formatDays(att.paidDaysTenths)],
                    ["Unpaid leave", `${formatDays(att.lopDaysTenths)} days`],
                    // An "as of" date, so it is never compared with today's balance on the Leave page.
                    [`Leave left at the end of ${slip.periodLabel.split(" ")[0]}`, att.leaveBalanceTenths === null ? "—" : `${formatDays(att.leaveBalanceTenths)} days`],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className="border-t border-sheet-line py-2">
                    <dt className="text-meta text-sheet-muted">{k}</dt>
                    <dd className="tabular mt-0.5 font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
        </div>
      )}

      <details className="group/emp mt-8 border-t border-sheet-line pt-3">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-[10px] text-ui font-semibold text-sheet-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
          <ChevronDown aria-hidden className="size-4 -rotate-90 text-sheet-muted transition-transform duration-(--dur-hover) ease-out group-open/emp:rotate-0" />
          Your details on this slip
        </summary>
        <dl className="mt-2 grid gap-x-8 text-ui sm:grid-cols-2">
          {(
            [
              ["Name on slip", slip.employeeName],
              ["Employee ID", slip.sheet.employee.code],
              ["Job title", slip.sheet.employee.designation],
              ["Department", slip.sheet.employee.department],
              ...(slip.sheet.show.bankDetails ? ([["Bank", `${slip.sheet.employee.bankName ?? "—"}${slip.sheet.employee.accountMasked ? ` ${slip.sheet.employee.accountMasked}` : ""}`]] as const) : []),
              ["Currency", `${currencyInfo(slip.net.currency).name} (${slip.net.currency})`],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-3 border-t border-sheet-line py-2 first:border-0 sm:[&:nth-child(2)]:border-0">
              <dt className="text-sheet-muted">{k}</dt>
              <dd className="min-w-0 font-medium break-words text-sheet-ink">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-meta text-sheet-muted">Your legal name appears only on salary slips, contracts and HR letters. Everywhere else the portal uses your work name.</p>
      </details>

      <footer className="mt-8 flex flex-wrap justify-between gap-x-6 gap-y-1 border-t border-sheet-line pt-4 text-meta text-sheet-muted">
        <span>{companyName ? `${companyName} · official` : "Official"} record of your pay for {slip.periodLabel}</span>
        <span className="tabular">
          Check code <span className="font-semibold text-sheet-ink">{slip.sheet.verifyCode}</span>
        </span>
      </footer>
    </article>
  );
}

/* ------------------------------------------------------------------ history */

export function SlipHistory({ slips, currentId }: { slips: MySlipDTO[]; currentId: string }) {
  return (
    <section aria-labelledby="history-title" className="slab">
      <div className="slab__head">
        <h2 id="history-title" className="kw-sub text-ink">
          Your salary slips
        </h2>
      </div>
      <nav aria-labelledby="history-title" className="p-2">
        <ul className="flex flex-col gap-0.5">
          {slips.map((s) => {
            const st = s.supersededBy ? { word: "Replaced", tone: "neutral" as const } : SLIP_STATE[slipState(s)];
            const here = s.id === currentId;
            return (
              <li key={s.id}>
                <Link
                  href={`/my/salary?slip=${s.id}`}
                  aria-current={here ? "page" : undefined}
                  className={cn(
                    "flex min-h-14 items-center gap-3 rounded-[12px] px-3 py-2 outline-none transition-colors duration-(--dur-hover) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus fine:hover:bg-raised",
                    here && "bg-action-tint fine:hover:bg-action-tint",
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-ui text-ink", here ? "font-semibold" : "font-medium")}>
                      {s.periodLabel}
                      {s.revision > 0 ? ` · corrected` : ""}
                    </span>
                    <span className="mt-1 block">
                      <StatusBadge tone={st.tone} size="sm">
                        {st.word}
                      </StatusBadge>
                    </span>
                  </span>
                  <span className="tabular shrink-0 text-ui font-medium text-ink">{fmtMoneyCode(s.net)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </section>
  );
}

/* ------------------------------------------------------------------ transfer */

/** "How we converted" in words and arithmetic: net pay × the rate = the amount sent. */
export function Conversion({ net, pkr, rate }: { net: Money; pkr: Money; rate: string }) {
  return (
    <div className="rounded-[12px] bg-raised px-4 py-3">
      <p className="text-label text-ink-2">How we converted</p>
      <p className="tabular mt-1 text-ui text-ink">
        {fmtMoneyCode(net)} × {Number(rate).toFixed(2)} = <strong className="font-semibold">{moneyCode(pkr)}</strong>
      </p>
      <p className="mt-1 text-meta text-ink-2">The rate is what our bank gave us for this month’s transfer. Your slip stays in {net.currency}.</p>
    </div>
  );
}

export function TransferMessages({ slip, timeZone }: { slip: MySlipDTO; timeZone: string }) {
  const reports = slip.transfer?.acks.filter((a) => a.kind === "discrepancy") ?? [];
  const received = slip.transfer?.acks.find((a) => a.kind === "received");
  if (!reports.length && !received) return null;
  return (
    <ul className="flex flex-col gap-3">
      {received && (
        <li className="flex items-start gap-2.5 text-ui text-ink">
          <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-ok-ink" />
          <span>
            You confirmed it arrived · <DateTimeText value={received.at} timeZone={timeZone} format="date" className="text-ink-2" />
          </span>
        </li>
      )}
      {reports.map((a) => (
        <li key={a.id} className="rounded-[12px] border border-line px-3 py-2.5 text-ui">
          <p className="text-ink">
            <span className="font-semibold">You wrote:</span> {a.message ?? "There is a problem with this transfer."}
          </p>
          <p className="mt-1 text-ink-2">{a.resolution ? <>Payroll replied: {a.resolution}</> : "Payroll is looking into it."}</p>
          <p className="mt-1.5 flex items-center gap-2 text-meta text-ink-2">
            <StatusBadge tone={a.resolvedAt ? "info" : "wait"} size="sm">
              {a.resolvedAt ? "Replied" : "Waiting for payroll"}
            </StatusBadge>
            <DateTimeText value={a.at} timeZone={timeZone} format="date" />
          </p>
        </li>
      ))}
    </ul>
  );
}

/** Skeleton shaped like the body under the page header: hero sentence and button, the sheet, the month list. */
export function SalarySkeleton() {
  return (
    <div aria-busy="true" aria-live="polite" aria-label="Loading your salary" className="flex flex-col gap-6">
      <div className="kw-hero flex gap-5 p-5 md:p-7">
        <span className="kw-bar size-12 shrink-0 rounded-[var(--r-tile)]" />
        <div className="flex flex-1 flex-col gap-3">
          <span className="kw-bar h-7 w-80 max-w-full" />
          <span className="kw-bar h-4 w-96 max-w-full" />
          <span className="kw-bar mt-2 h-11 w-44" />
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <span className="kw-bar h-[36rem] rounded-[var(--r-card)]" />
        <span className="kw-bar h-72 rounded-[var(--r-card)]" />
      </div>
    </div>
  );
}


