"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useMobileNode } from "@/components/shell/mobile-bar";
import type { MoneyDTO } from "@/platform/money";
import type { ActionResult } from "@/platform/http/result";
import { acknowledgeDisbursementAction } from "../actions";
import { FormAlert, FormRow, SubmitButton, useActionSubmit } from "./form-kit";
import { inputAmount, moneyCode } from "./format";

/** The phone bar's raised node on the salary page: download the slip PDF (minted on tap). */
export function SlipDownloadNode({ getUrl }: { getUrl: () => Promise<ActionResult<string>> }) {
  useMobileNode({
    label: "Download salary slip",
    icon: Download,
    onSelect: async () => {
      const res = await getUrl();
      if (!res.ok) toast.error(res.error.message);
      else window.location.assign(res.data);
    },
  });
  return null;
}

/**
 * Employee confirmation loop (PAY-10): "Confirm you received it" or "Report a problem" (quiet).
 * `primary` draws the confirm button as the page's primary action (the one thing waiting on the
 * person); otherwise it is a secondary (outline) button.
 */
export function AckActions({
  disbursementId,
  pkr,
  period,
  canConfirm,
  canReport,
  compact,
  primary,
}: {
  disbursementId: string;
  pkr: MoneyDTO;
  period: string;
  canConfirm: boolean;
  canReport: boolean;
  compact?: boolean;
  primary?: boolean;
}) {
  const [open, setOpen] = useState<"received" | "discrepancy" | null>(null);
  const { run, pending, errors, formError } = useActionSubmit();
  const [stated, setStated] = useState(inputAmount(pkr).replace(/\.00$/, ""));
  const [message, setMessage] = useState("");

  if (!canConfirm && !canReport) return null;
  // A "received" amount that differs from the recorded transfer goes to payroll as a problem report.
  const statedMinor = Math.round(Number(stated.replace(/,/g, "")) * 100);
  const differs = open === "received" && stated.trim() !== "" && Number.isFinite(statedMinor) && statedMinor !== pkr.amount;
  const submit = (kind: "received" | "discrepancy") =>
    run(() => acknowledgeDisbursementAction({ disbursementId, kind, statedPkr: stated, message: kind === "discrepancy" || differs ? message : null }), {
      onSuccess: (r) => {
        toast.success(r.kind === "received" ? "Salary marked as received" : "Problem sent to payroll", { description: r.kind === "received" ? `Thanks. ${period} is all done.` : "Payroll will reply here and in your Inbox." });
        setOpen(null);
      },
    });

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {canConfirm && (
          <Button type="button" variant={primary ? "default" : "outline"} size={compact ? "sm" : primary ? "lg" : "default"} onClick={() => setOpen("received")}>
            Yes, I received it
          </Button>
        )}
        {canReport && (
          <Button type="button" variant="ghost" size={compact ? "sm" : primary ? "lg" : "default"} onClick={() => setOpen("discrepancy")}>
            Report a problem
          </Button>
        )}
      </div>

      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (open) void submit(open);
            }}
            className="space-y-5"
          >
            <DialogHeader>
              <DialogTitle>{open === "received" ? `Did your ${period} salary arrive?` : `What is wrong with your ${period} transfer?`}</DialogTitle>
              <DialogDescription>
                {open === "received" ? `We sent ${moneyCode(pkr)} to your bank. Check the amount your bank shows, then confirm.` : "Tell us what looks wrong. Payroll sees it at once and replies here and in your Inbox."}
              </DialogDescription>
            </DialogHeader>
            <FormRow
              label={`Amount your bank shows (${pkr.currency})`}
              htmlFor="ack-stated"
              error={errors.statedPkr}
              optional={open === "discrepancy"}
              hint={differs ? `This is different from the ${moneyCode(pkr)} we sent, so payroll will check it with you.` : undefined}
            >
              <Input id="ack-stated" inputMode="decimal" value={stated} onChange={(e) => setStated(e.target.value)} className="tabular" />
            </FormRow>
            {(open === "discrepancy" || differs) && (
              <FormRow label="What is wrong?" htmlFor="ack-message" error={errors.message} optional={open !== "discrepancy"}>
                <Textarea id="ack-message" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={`For example: my bank shows ${pkr.currency} 25 less than the slip.`} />
              </FormRow>
            )}
            <FormAlert message={Object.keys(errors).length ? null : formError} />
            <DialogFooter>
              <Button type="button" variant="quiet" onClick={() => setOpen(null)}>
                Cancel
              </Button>
              <SubmitButton pending={pending} variant="default">
                {open === "received" && !differs ? "Yes, I received it" : "Send to payroll"}
              </SubmitButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
