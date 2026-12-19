"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { MoneyText } from "@/components/shell/money-text";
import { StatusBadge } from "@/components/shell/status-badge";
import { money, toMajorString, type MoneyDTO } from "@/platform/money";
import { toast } from "sonner";
import { getSlipUrlAction, issueSlipCorrectionAction, resolveDiscrepancyAction, retrySlipRenderAction } from "../actions";
import { AmountRow, DownloadButton, FormAlert, FormRow, SubmitButton, useActionSubmit, useDrawerSide, useSubmitChord } from "./form-kit";
import type { CatalogueDTO } from "./run-items";
import { splitPayrollName } from "./format";
import { UserAvatar } from "@/components/shell/user-avatar";

export interface SlipRowDTO {
  id: string;
  employeeName: string;
  employeeCode: string;
  payslipNo: string;
  revision: number;
  supersededBy: string | null;
  correctionReason: string | null;
  net: MoneyDTO;
  verifyCode: string;
  rendered: boolean;
  renderError: string | null;
  ack: { id: string; kind: "received" | "discrepancy"; resolved: boolean; message: string | null } | null;
  lines: { lineTypeId: string; label: string; kind: "earning" | "deduction"; amount: number }[];
}

function CorrectionSheet({ runId, slip, catalogue, onClose }: { runId: string; slip: SlipRowDTO; catalogue: CatalogueDTO[]; onClose: () => void }) {
  const byId = new Map(slip.lines.map((l) => [l.lineTypeId, l.amount]));
  const [amounts, setAmounts] = useState<Record<string, string>>(Object.fromEntries(catalogue.map((c) => [c.id, byId.get(c.id) ? toMajorString(money(byId.get(c.id)!, slip.net.currency)) : ""])));
  const [reason, setReason] = useState("");
  const { run, pending, errors, formError } = useActionSubmit();
  const formRef = useRef<HTMLFormElement>(null);
  useSubmitChord(formRef);
  return (
    <form
      ref={formRef}
      className="flex h-full min-h-0 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => issueSlipCorrectionAction({ runId, slipId: slip.id, reason, lines: catalogue.map((c) => ({ lineTypeId: c.id, amount: amounts[c.id] ?? "" })) }), {
          success: `Corrected slip issued · ${slip.employeeName} hears about it when the PDF is ready`,
          onSuccess: onClose,
        });
      }}
    >
      <SheetHeader>
        <SheetTitle>Correct salary slip {slip.payslipNo}</SheetTitle>
        <SheetDescription>
          A correction never changes the sent slip. It issues corrected slip {slip.revision + 1}, linked to this one, and {slip.employeeName} sees both. If take-home pay changes, the corrected slip keeps the original rupee transfer and states the US dollar difference to settle separately.
        </SheetDescription>
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-4">
        {(["earning", "deduction"] as const).map((kind) => (
          <fieldset key={kind}>
            <legend className="kw-sub kw-sub--dense mb-1 text-ink">{kind === "earning" ? "Earnings" : "Deductions"}</legend>
            <div className="ledger">
              {catalogue
                .filter((c) => c.kind === kind)
                .map((c) => (
                  <AmountRow
                    key={c.id}
                    id={`cor-${c.id}`}
                    label={c.label}
                    value={amounts[c.id] ?? ""}
                    readOnly={c.code === "lop"}
                    hint={c.code === "lop" ? "Worked out again from the corrected pay and this month’s unpaid leave days when the corrected slip is issued." : undefined}
                    onChange={(v) => setAmounts((a) => ({ ...a, [c.id]: v }))}
                  />
                ))}
            </div>
          </fieldset>
        ))}
        <FormRow label="Reason for the correction" htmlFor="cor-reason" error={errors.reason} hint="Printed on the corrected slip">
          <Textarea id="cor-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </FormRow>
        <FormAlert message={Object.keys(errors).length ? null : formError} />
      </div>
      <SheetFooter className="flex-row items-center justify-between gap-3 border-t border-line">
        <Button type="button" variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        <SubmitButton pending={pending} variant="node" chord="⌘↵">
          Issue corrected slip
        </SubmitButton>
      </SheetFooter>
    </form>
  );
}

function ResolveDialog({ runId, ack, name, onClose }: { runId: string; ack: { id: string; message: string | null }; name: string; onClose: () => void }) {
  const [resolution, setResolution] = useState("");
  const { run, pending, errors } = useActionSubmit();
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => resolveDiscrepancyAction({ runId, ackId: ack.id, resolution }), { success: `Reply sent to ${name}`, onSuccess: onClose });
      }}
    >
      <DialogHeader>
        <DialogTitle>Reply to {name}</DialogTitle>
        <DialogDescription>“{ack.message}”</DialogDescription>
      </DialogHeader>
      <FormRow label="Your reply" htmlFor="resolution" error={errors.resolution} hint="They see this on their salary page">
        <Textarea id="resolution" rows={4} value={resolution} onChange={(e) => setResolution(e.target.value)} />
      </FormRow>
      <DialogFooter>
        <Button type="button" variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        <SubmitButton pending={pending} variant="outline">
          Mark resolved
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}

function renderState(s: SlipRowDTO) {
  // A finished PDF is the normal case and is counted once above the list (say it once); only problems show here.
  if (s.rendered) return null;
  if (s.renderError) return <StatusBadge tone="danger">PDF failed</StatusBadge>;
  return <StatusBadge tone="info">Making PDF…</StatusBadge>;
}

function ackState(s: SlipRowDTO) {
  if (s.supersededBy) return <StatusBadge tone="muted">Replaced</StatusBadge>;
  if (s.ack?.kind === "received") return <StatusBadge tone="success">Received</StatusBadge>;
  if (s.ack?.kind === "discrepancy" && !s.ack.resolved) return <StatusBadge tone="danger">Problem reported</StatusBadge>;
  if (s.ack?.kind === "discrepancy") return <StatusBadge tone="info">Replied</StatusBadge>;
  return <StatusBadge tone="wait">Waiting for them</StatusBadge>;
}

/** Slips as ledger rows (§11.8): legal name · slip number · net · render word · confirmation word · quiet actions. */
export function SlipsPanel({ runId, slips, catalogue, canPublish, canResolve }: { runId: string; slips: SlipRowDTO[]; catalogue: CatalogueDTO[]; canPublish: boolean; canResolve: boolean }) {
  const [correcting, setCorrecting] = useState<SlipRowDTO | null>(null);
  const [resolving, setResolving] = useState<SlipRowDTO | null>(null);
  const side = useDrawerSide();
  const rendered = slips.filter((s) => s.rendered).length;
  const confirmed = slips.filter((s) => !s.supersededBy && s.ack?.kind === "received").length;
  const problems = slips.filter((s) => !s.supersededBy && s.ack?.kind === "discrepancy" && !s.ack.resolved).length;

  if (slips.length === 0) return <p className="text-body text-ink-muted">Salary slips appear here when you publish: one for each person, fixed at that moment and made into a PDF once.</p>;

  return (
    <div className="space-y-4">
      <p className="text-cell text-ink-muted">
        {rendered} of {slips.length} PDFs ready · {confirmed} of {slips.length} people confirmed their pay arrived
        {problems ? ` · ${problems} ${problems === 1 ? "problem" : "problems"} reported` : ""}
      </p>
      <Ledger>
        {slips.map((s) => (
          <LedgerRow
            key={s.id}
            lines={2}
            className={s.supersededBy ? "opacity-70" : undefined}
            label={
              <span className="flex items-center gap-3">
                <UserAvatar name={splitPayrollName(s.employeeName).work} size="sm" />
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-ink">{splitPayrollName(s.employeeName).work}</span>
                  <span className="block truncate text-meta font-normal text-ink-2">Name on slip: {splitPayrollName(s.employeeName).legal}</span>
                </span>
              </span>
            }
            meta={
              <span className="tabular">
                {s.payslipNo} · check code {s.verifyCode}
                {s.supersededBy ? ` · replaced by ${s.supersededBy}` : ""}
                {s.correctionReason ? ` · correction: ${s.correctionReason}` : ""}
                {s.renderError ? ` · ${s.renderError}` : ""}
              </span>
            }
            state={
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {renderState(s)}
                {ackState(s)}
              </span>
            }
            value={<MoneyText value={s.net} />}
            action={
              <span className="flex flex-wrap justify-end gap-1">
                {s.rendered && <DownloadButton getUrl={getSlipUrlAction.bind(null, { slipId: s.id })} label="PDF" size="sm" variant="ghost" ariaLabel={`Download ${s.payslipNo}`} />}
                {!s.rendered && canPublish && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const r = await retrySlipRenderAction({ runId, slipId: s.id });
                      if (r.ok) toast.success("PDF is being made again");
                      else toast.error(r.error.message);
                    }}
                  >
                    Try the PDF again
                  </Button>
                )}
                {canResolve && s.ack?.kind === "discrepancy" && !s.ack.resolved && (
                  <Button size="sm" variant="outline" onClick={() => setResolving(s)}>
                    Reply
                  </Button>
                )}
                {canPublish && !s.supersededBy && s.rendered && (
                  <Button size="sm" variant="quiet" onClick={() => setCorrecting(s)}>
                    Correct
                  </Button>
                )}
              </span>
            }
          >
            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 sm:hidden">
              {renderState(s)}
              {ackState(s)}
            </span>
          </LedgerRow>
        ))}
      </Ledger>
      <Sheet open={correcting !== null} onOpenChange={(o) => !o && setCorrecting(null)}>
        <SheetContent side={side} className={side === "bottom" ? "h-[82dvh]" : "w-full sm:max-w-lg"}>
          {correcting && <CorrectionSheet runId={runId} slip={correcting} catalogue={catalogue.filter((c) => c.code !== "lop" || correcting.lines.some((l) => l.lineTypeId === c.id))} onClose={() => setCorrecting(null)} />}
        </SheetContent>
      </Sheet>
      <Dialog open={resolving !== null} onOpenChange={(o) => !o && setResolving(null)}>
        <DialogContent>{resolving?.ack && <ResolveDialog runId={runId} ack={resolving.ack} name={resolving.employeeName} onClose={() => setResolving(null)} />}</DialogContent>
      </Dialog>
    </div>
  );
}
