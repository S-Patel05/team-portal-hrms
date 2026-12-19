"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyText } from "@/components/shell/money-text";
import { StatusBadge } from "@/components/shell/status-badge";
import { clearCrPriceImpactAction, saveCrPriceImpactAction } from "../actions";
import { minorToMajorInput, parseMajor } from "../lib/calc";
import type { CrImpact } from "../lib/dto";
import { useAction } from "./use-action";

function Row({ proposalId, cr, canEdit }: { proposalId: string; cr: CrImpact; canEdit: boolean }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = useState(cr.deltaMinor === null ? "" : minorToMajorInput(cr.deltaMinor));
  const [note, setNote] = useState(cr.note);
  const parsed = amount.trim() === "" ? null : parseMajor(amount);
  const invalid = amount.trim() !== "" && parsed === null;
  return (
    <li className="grid gap-3 px-5 py-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-body">
          <span className="tabular font-medium">{cr.key}</span>
          <span className="truncate">{cr.title}</span>
          <StatusBadge status={cr.status} />
        </p>
        <p className="mt-1 text-cell text-ink-muted">
          {cr.deltaMinor === null ? (
            "No price impact recorded yet."
          ) : (
            <>
              Recorded impact <MoneyText amount={cr.deltaMinor} currency={cr.currency} signDisplay="exceptZero" className="text-cell" />
            </>
          )}
        </p>
      </div>
      {canEdit ? (
        <form
          className="flex flex-wrap items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (parsed === null) return;
            void run(saveCrPriceImpactAction, { proposalId, changeRequestId: cr.changeRequestId, currency: cr.currency, deltaMinor: parsed, note }, { success: `${cr.key} price impact saved` });
          }}
        >
          <div className="w-32">
            <Input aria-label={`${cr.key} price change (${cr.currency}, negative reduces the price)`} inputMode="decimal" className="tabular h-9 coarse:h-11 text-right" placeholder="+0.00" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={invalid || undefined} />
            {invalid && <p className="mt-1 text-cell text-bad">Enter an amount like 2950 or -500.</p>}
          </div>
          <Input aria-label={`${cr.key} note`} className="h-9 coarse:h-11 min-w-40 flex-1" placeholder="Why it changes the price" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
          <Button type="submit" size="sm" variant="outline" disabled={pending || parsed === null}>
            Save
          </Button>
          {cr.deltaMinor !== null && (
            <Button type="button" size="sm" variant="quiet" disabled={pending} onClick={() => run(clearCrPriceImpactAction, { proposalId, changeRequestId: cr.changeRequestId }, { success: `${cr.key} price impact cleared` })}>
              Clear
            </Button>
          )}
        </form>
      ) : (
        cr.note && <p className="text-cell text-ink-muted">{cr.note}</p>
      )}
    </li>
  );
}

/** Price impact of change requests on the proposal's specification, keyed by their pricing refs. */
export function CrImpacts({ proposalId, impacts, canEdit }: { proposalId: string; impacts: CrImpact[]; canEdit: boolean }) {
  if (!impacts.length) {
    return <p className="p-5 text-cell text-ink-muted">No change request on this specification is marked as affecting price. A manager marks that on the change request itself.</p>;
  }
  return (
    <ul className="divide-y divide-line">
      {impacts.map((cr) => (
        <Row key={cr.changeRequestId} proposalId={proposalId} cr={cr} canEdit={canEdit} />
      ))}
    </ul>
  );
}
