"use client";

import { useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MoneyText } from "@/components/shell/money-text";
import { CircleCheck, CircleX } from "lucide-react";
import { StatusBadge } from "@/components/shell/status-badge";
import { StickyActionBar } from "@/components/shell/sticky-action-bar";
import { currencyInfo, type Currency, type MoneyDTO } from "@/platform/money";
import { cn } from "@/lib/utils";
import { reconcileRunAction } from "../actions";
import { FormAlert, FormRow, SubmitButton, useActionSubmit, useSubmitChord } from "./form-kit";
import { moneyCode } from "./format";

export interface ReconLineDTO {
  key: string;
  label: string;
  amount: MoneyDTO;
  hint?: string;
}

const EMPHASIS = new Set(["usd_converted", "pkr_at_rate", "disbursed", "closing_balance"]);
const EXPLAINED = new Set(["rounding_remainder", "fx_variance", "funding_surplus", "transfer_fees"]);

/** Rows on the sending (base currency) side; the rest are the payout side. Keys are stable (see calc.ts). */
const BASE_SIDE = new Set(["run_net_usd", "usd_sent", "usd_fees", "usd_converted", "usd_surplus"]);

function Amount({ m, strong, base }: { m: MoneyDTO; strong?: boolean; base?: boolean }) {
  if (base) return <MoneyText value={m} className={strong ? "font-medium text-ink" : undefined} />;
  return <span className={cn("tabular whitespace-nowrap", strong ? "font-medium text-ink" : "text-ink")}>{m.amount < 0 ? `−${moneyCode({ ...m, amount: -m.amount })}` : moneyCode(m)}</span>;
}

/** One side of the balance: ruled figure rows, the sides' totals in weight 500 (never a fill). */
function Side({ title, rows, base }: { title: string; rows: ReconLineDTO[]; base?: boolean }) {
  return (
    <section aria-label={title} className="min-w-0">
      <h3 className="kw-sub kw-sub--dense mb-1 flex items-baseline justify-between gap-3 text-ink">
        {title}
        <span className="text-cell font-normal text-ink-muted">{rows[0]?.amount.currency}</span>
      </h3>
      <dl className="ledger">
        {rows.map((l) => {
          const strong = EMPHASIS.has(l.key);
          const explained = EXPLAINED.has(l.key) && l.amount.amount !== 0;
          return (
            <div key={l.key} className={cn("ledger-row", l.hint && "ledger-row--two")}>
              <dt className="min-w-0">
                <span className={cn("block truncate text-body", strong ? "font-medium text-ink" : "text-ink-muted")}>
                  {l.label}
                  {explained && <span className="ml-2 text-cell font-normal text-ink-muted">explained</span>}
                </span>
                {l.hint && <span className="mt-0.5 block truncate text-cell text-ink-muted">{l.hint}</span>}
              </dt>
              <dd className="text-right">
                <Amount m={l.amount} strong={strong} base={base} />
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

/** PAY-06: every difference is a named row; Reconciled needs every gate green and the stated float to tie out. */
export function ReconPanel({
  runId,
  lines,
  gates,
  closing,
  signedOff,
  canReconcile,
  fundingToExplain = null,
  base,
  payout,
}: {
  runId: string;
  /** The run's currencies: net pay (base) and payout. */
  base: Currency;
  payout: Currency;
  lines: ReconLineDTO[];
  gates: { key: string; label: string; ok: boolean; detail?: string }[];
  closing: MoneyDTO | null;
  signedOff: { stated: MoneyDTO; closing: MoneyDTO; notes: string | null } | null;
  canReconcile: boolean;
  /** A funding surplus/shortfall the sign-off notes must explain (PAY-06). */
  fundingToExplain?: MoneyDTO | null;
}) {
  const [stated, setStated] = useState("");
  const [notes, setNotes] = useState("");
  const { run, pending, errors, formError } = useActionSubmit();
  const formRef = useRef<HTMLFormElement>(null);
  useSubmitChord(formRef);
  const allGreen = gates.every((g) => g.ok);
  const open = gates.filter((g) => !g.ok).length;
  const usd = lines.filter((l) => BASE_SIDE.has(l.key));
  const pkr = lines.filter((l) => !BASE_SIDE.has(l.key));
  const baseName = currencyInfo(base).unit[1];
  const payoutName = currencyInfo(payout).unit[1];

  if (lines.length === 0) {
    return (
      <p className="text-body text-ink-muted">
        The balance check opens once the money that arrived is recorded: the {base} sent on one side, the {payout} paid out and left over on the other.
      </p>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 border-b border-line pb-5">
        <div>
          <p className="flex items-baseline gap-2">
            <span className="kw-figure-sm text-ink">{closing ? moneyCode(closing) : "—"}</span>
            <span className="text-cell text-ink-muted">left in the account, worked out</span>
          </p>
          <p className="mt-2 text-cell text-ink-muted">What the paying account should hold after every transfer, rounding and fee.</p>
        </div>
        <p>
          <StatusBadge tone={allGreen ? "success" : "warning"}>
            {signedOff ? "Balance checked" : allGreen ? "Every check passes · ready to sign off" : `${open} ${open === 1 ? "check" : "checks"} still open`}
          </StatusBadge>
        </p>
      </div>

      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-2">
        <Side title={base === payout ? "Money sent" : baseName} rows={usd} base />
        <Side title={base === payout ? "Money paid out" : payoutName} rows={pkr} />
      </div>

      <section aria-labelledby="recon-gates" className="border-t border-line pt-5">
        <h3 id="recon-gates" className="kw-sub kw-sub--dense mb-1 text-ink">
          Before sign-off
        </h3>
        <ul className="ledger">
          {gates.map((g) => (
            <li key={g.key} className={cn("ledger-row", g.detail && "ledger-row--two")}>
              <span className="min-w-0">
                <span className="flex items-center gap-2 text-body text-ink">
                  {g.ok ? <CircleCheck className="size-4 shrink-0 text-ok" aria-hidden /> : <CircleX className="size-4 shrink-0 text-bad" aria-hidden />}
                  <span className="sr-only">{g.ok ? "Done: " : "Not done: "}</span>
                  <span className="truncate">{g.label}</span>
                </span>
                {g.detail && <span className="mt-0.5 block truncate pl-6 text-cell text-ink-muted">{g.detail}</span>}
              </span>
              <span className={cn("text-cell", g.ok ? "text-ok" : "text-bad")}>{g.ok ? "Done" : "Open"}</span>
            </li>
          ))}
        </ul>
      </section>

      {signedOff ? (
        <section aria-label="Sign-off" className="border-t border-line pt-5">
          <p className="text-body text-ink">
            Carry-over float <span className="tabular font-medium">{moneyCode(signedOff.closing)}</span> tied out to the stated balance of <span className="tabular">{moneyCode(signedOff.stated)}</span>.
          </p>
          {signedOff.notes && <p className="mt-2 text-body text-ink-muted">{signedOff.notes}</p>}
        </section>
      ) : canReconcile ? (
        <form
          ref={formRef}
          className="max-w-[560px] space-y-5 border-t border-line pt-5"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => reconcileRunAction({ runId, statedClosing: stated, notes }), { success: "Balance checked" });
          }}
        >
          <div>
            <h3 className="kw-sub kw-sub--dense text-ink">Sign off</h3>
            <p className="mt-1 text-body text-ink-muted">
              Enter the {payout} balance your statement shows after every transfer. It must equal the computed carry-over of <span className="tabular font-medium text-ink">{closing ? moneyCode(closing) : "—"}</span>.
            </p>
          </div>
          <FormRow label={`Balance left in the account (${payout})`} htmlFor="statedClosing" error={errors.statedClosing}>
            <Input id="statedClosing" inputMode="decimal" className="tabular" value={stated} onChange={(e) => setStated(e.target.value)} required />
          </FormRow>
          <FormRow
            label="Notes"
            htmlFor="recon-notes"
            optional={!fundingToExplain}
            required={Boolean(fundingToExplain)}
            error={errors.notes}
            hint={fundingToExplain ? `Explain the funding ${fundingToExplain.amount < 0 ? "shortfall" : "surplus"} of ${moneyCode({ ...fundingToExplain, amount: Math.abs(fundingToExplain.amount) })} (for example, sender fees or extra ${base} the owner sent).` : undefined}
          >
            <Textarea id="recon-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} required={Boolean(fundingToExplain)} />
          </FormRow>
          <FormAlert message={Object.keys(errors).length ? null : formError} />
          <StickyActionBar className="-mx-5 -mb-[1.125rem] rounded-b-md bg-slab/92 px-5 md:-mx-5 md:px-5" state={allGreen ? "Every check passes. Signing off locks the money in and the transfers." : `Finish ${open} ${open === 1 ? "check" : "checks"} above first.`}>
            <SubmitButton pending={pending} variant="node" disabled={!allGreen} chord="⌘↵">
              Sign off the balance
            </SubmitButton>
          </StickyActionBar>
        </form>
      ) : null}
    </div>
  );
}
