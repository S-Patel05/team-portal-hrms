"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { createRunAction } from "../actions";
import { FormAlert, FormRow, SubmitButton, useActionSubmit } from "./form-kit";

/**
 * Start a payroll run. `variant="node"` only when this is the screen's one orange object (no
 * open run); otherwise an outline button beside the open run's action.
 */
export function NewRunDialog({ defaultMonth, variant = "node", label }: { defaultMonth: string; variant?: "node" | "outline" | "ghost"; label?: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const [open, setOpen] = useState(params.get("new") === "1");
  const [period, setPeriod] = useState(defaultMonth);
  const [payDate, setPayDate] = useState("");
  const [notes, setNotes] = useState("");
  const { run, pending, errors, formError } = useActionSubmit();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={variant} size={variant === "node" ? "lg" : "default"}>{label ?? "Start a month"}</Button>
      </DialogTrigger>
      <DialogContent>
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => createRunAction({ period, payDate: payDate || null, notes }), {
              success: "Payroll draft created",
              refresh: false,
              onSuccess: (d) => router.push(`/payroll/runs/${d.id}`),
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>Start a payroll month</DialogTitle>
            <DialogDescription>We draft one line for each active person from their pay on the last day of the month. Unpaid leave comes from approved leave.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormRow label="Month" htmlFor="run-period" error={errors.period}>
              <Input id="run-period" type="month" required value={period} onChange={(e) => setPeriod(e.target.value)} />
            </FormRow>
            <FormRow label="Pay date" htmlFor="run-paydate" optional hint="Leave empty for the last working day.">
              <Input id="run-paydate" type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
            </FormRow>
          </div>
          <FormRow label="Note for the approver" htmlFor="run-notes" optional>
            <Textarea id="run-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </FormRow>
          <FormAlert message={Object.keys(errors).length ? null : formError} />
          <DialogFooter>
            <Button type="button" variant="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <SubmitButton pending={pending} variant="node">
              Create draft
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
