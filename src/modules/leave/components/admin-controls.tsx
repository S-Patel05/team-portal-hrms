"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, Save, SlidersHorizontal } from "lucide-react";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { adjustBalanceAction, applyCalendarAdjustmentAction, runAccrualsAction, updateLeaveSettingsAction } from "../actions";
import type { ApprovalRouting } from "../schema";
import type { CalendarImpactRow } from "../service";
import { Days, formatIsoDate } from "./leave-ui";

export function LeaveSettingsForm({ initial, disabled }: { initial: { approvalRouting: ApprovalRouting; escalateAfterDays: number; showTypeToTeam: boolean }; disabled?: boolean }) {
  const router = useRouter();
  const id = useId();
  const [v, setV] = useState({ ...initial, escalateAfterDays: String(initial.escalateAfterDays) });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dirty = v.approvalRouting !== initial.approvalRouting || Number(v.escalateAfterDays) !== initial.escalateAfterDays || v.showTypeToTeam !== initial.showTypeToTeam;
  const formRef = useRef<HTMLFormElement>(null);
  useMobileNode({ label: "Save settings", icon: Save, when: ["other"], disabled: !dirty || pending || !!disabled, onSelect: () => formRef.current?.requestSubmit() });
  return (
    <form
      ref={formRef}
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError(null);
          const res = await updateLeaveSettingsAction({ approvalRouting: v.approvalRouting, escalateAfterDays: Number(v.escalateAfterDays || 0), showTypeToTeam: v.showTypeToTeam });
          if (!res.ok) {
            setError(res.error.message);
            return;
          }
          toast.success("Leave settings saved");
          router.refresh();
        });
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-route`}>Approval route</Label>
        <Select value={v.approvalRouting} onValueChange={(r) => setV({ ...v, approvalRouting: r as ApprovalRouting })} disabled={disabled}>
          <SelectTrigger id={`${id}-route`} className="w-full sm:w-80">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="lead_then_manager">Team Lead, then Manager</SelectItem>
            <SelectItem value="manager_only">Manager only</SelectItem>
            <SelectItem value="lead_only">Team Lead only</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-cell text-ink-muted">Requests from Team Leads and Managers always go to the next level up. Nobody approves their own leave.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-esc`}>Escalate after</Label>
        <div className="flex items-center gap-2">
          <Input id={`${id}-esc`} type="number" min={0} max={30} step={1} value={v.escalateAfterDays} onChange={(e) => setV({ ...v, escalateAfterDays: e.target.value })} className="w-24" disabled={disabled} />
          <span className="text-body text-ink-muted">days waiting at one step</span>
        </div>
        <p className="text-cell text-ink-muted">The approvers get a reminder and the next level (or a leave admin) can decide. 0 turns this off.</p>
      </div>
      <div className="flex items-start justify-between gap-4 sm:max-w-xl">
        <div className="space-y-0.5">
          <Label htmlFor={`${id}-show`}>Show leave types to colleagues</Label>
          <p className="text-cell text-ink-muted">Off: teammates see “Out”, approvers see the type. Keeps sick leave private.</p>
        </div>
        <Switch id={`${id}-show`} checked={v.showTypeToTeam} onCheckedChange={(c) => setV({ ...v, showTypeToTeam: c })} disabled={disabled} />
      </div>
      {error && (
        <p role="alert" className="text-cell text-bad">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button type="submit" variant="node" className="hidden md:inline-flex" aria-disabled={!dirty || pending || disabled || undefined} onClick={(e) => { if (!dirty || pending || disabled) e.preventDefault(); }}>
          {pending && <Spinner data-icon="inline-start" />}
          Save settings
        </Button>
        <span className="text-cell text-ink-muted" aria-live="polite">{dirty ? "Unsaved changes" : "Saved"}</span>
      </div>
    </form>
  );
}

export function RunAccrualsButton({ disabled }: { disabled?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      variant="outline"
      disabled={pending || disabled}
      onClick={() =>
        start(async () => {
          const res = await runAccrualsAction({});
          if (!res.ok) {
            toast.error(res.error.message);
            return;
          }
          const d = res.data;
          const total = d.accruals + d.carryOvers + d.expiries + d.yearEnds;
          const deferred = d.deferredCloses
            ? ` ${d.deferredCloses} year-end ${d.deferredCloses === 1 ? "close waits" : "closes wait"} for pending requests in that year.`
            : "";
          toast.success(total ? `Posted ${total} ledger ${total === 1 ? "entry" : "entries"}` : "Balances are already up to date", {
            description: (total ? `${d.accruals} accruals, ${d.carryOvers} carry-overs, ${d.expiries} expiries, ${d.yearEnds} year-end closes.` : "Accruals run nightly and never post the same period twice.") + deferred,
          });
          router.refresh();
        })
      }
    >
      {pending ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
      Run accruals now
    </Button>
  );
}

export function CalendarImpactList({ rows, disabled }: { rows: CalendarImpactRow[]; disabled?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <ul className="ledger">
      {rows.map((r) => (
        <li key={r.requestId} className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-0.5">
            <p className="text-body text-ink">
              {r.employeeName} · {r.typeName}, {r.period}
            </p>
            <p className="text-cell text-ink-muted">
              {r.status === "pending" ? "Pending: will be recounted automatically when approved. " : ""}
              Counted <Days units={r.frozenUnits} />
              {r.recountedUnits !== null ? (
                <>
                  , now <Days units={r.recountedUnits} />
                </>
              ) : (
                <>, now no working days ({r.error})</>
              )}
              {r.removed.length ? ` · no longer counted: ${r.removed.map((d) => formatIsoDate(d, "weekday")).join(", ")}` : ""}
              {r.added.length ? ` · newly counted: ${r.added.map((d) => formatIsoDate(d, "weekday")).join(", ")}` : ""}
            </p>
          </div>
          {r.status === "approved" && r.recountedUnits !== null && (
            <Button
              size="sm"
              variant="outline"
              disabled={disabled || busy === r.requestId}
              onClick={async () => {
                setBusy(r.requestId);
                const res = await applyCalendarAdjustmentAction({ requestId: r.requestId });
                setBusy(null);
                if (!res.ok) {
                  toast.error(res.error.message);
                  return;
                }
                toast.success("Recount applied", { description: "The difference was posted to the ledger and the employee was notified." });
                router.refresh();
              }}
            >
              {busy === r.requestId && <Spinner data-icon="inline-start" />}
              Apply recount
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** LEAVE-07: manual adjustment with a reason (ledger + audit). */
export function AdjustBalanceDialog({ employeeId, employeeName, types, disabled }: { employeeId: string; employeeName: string; types: { id: string; name: string; available: number | null }[]; disabled?: boolean }) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [leaveTypeId, setLeaveTypeId] = useState(types[0]?.id ?? "");
  const [direction, setDirection] = useState<"add" | "deduct">("add");
  const [days, setDays] = useState("1");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const type = types.find((t) => t.id === leaveTypeId);
  const amount = Number(days || 0) * (direction === "add" ? 1 : -1);
  useMobileNode({ label: "Adjust balance", icon: SlidersHorizontal, when: ["other"], disabled: !!disabled, onSelect: () => setOpen(true) });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setErrors({});
          setMessage(null);
          setReason("");
          setDays("1");
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="node" className={cn(open ? "hidden" : "hidden md:inline-flex")} aria-disabled={disabled || undefined}>
          Adjust balance
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Adjust {employeeName.split(" ")[0]}’s balance</DialogTitle>
          <DialogDescription>Adds a ledger entry with your reason. {employeeName.split(" ")[0]} is notified and it appears in the audit log. Nothing is overwritten.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-type`}>Leave type</Label>
            <Select value={leaveTypeId} onValueChange={setLeaveTypeId}>
              <SelectTrigger id={`${id}-type`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {types.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <ToggleGroup type="single" variant="outline" value={direction} onValueChange={(v) => v && setDirection(v as "add" | "deduct")} aria-label="Add or deduct">
              <ToggleGroupItem value="add">Add</ToggleGroupItem>
              <ToggleGroupItem value="deduct">Deduct</ToggleGroupItem>
            </ToggleGroup>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-days`}>Days</Label>
              <Input id={`${id}-days`} type="number" min={0.5} step={0.5} value={days} onChange={(e) => setDays(e.target.value)} className="w-24" aria-invalid={!!errors.days || !!errors.units || undefined} />
            </div>
          </div>
          {(errors.days || errors.units) && <p role="alert" className="text-cell text-bad">{(errors.days ?? errors.units)?.[0]}</p>}
          {type && type.available !== null && Number.isFinite(amount) && amount !== 0 && (
            <p className="text-body text-ink-muted">
              <Days units={type.available} /> available now → <span className="font-medium text-ink"><Days units={type.available + Math.round(amount * 2)} /></span> after
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-reason`}>Reason</Label>
            <Textarea id={`${id}-reason`} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Comp-off for weekend release support on 8 Nov" aria-invalid={!!errors.reason || undefined} />
            {errors.reason && <p role="alert" className="text-cell text-bad">{errors.reason[0]}</p>}
          </div>
        </div>
        {message && (
          <p role="alert" className="text-cell text-bad">
            {message}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            disabled={pending || !reason.trim() || !Number(days)}
            onClick={() =>
              start(async () => {
                setErrors({});
                setMessage(null);
                const res = await adjustBalanceAction({ employeeId, leaveTypeId, days: amount, reason });
                if (!res.ok) {
                  setErrors(res.error.fieldErrors ?? {});
                  setMessage(res.error.message);
                  return;
                }
                toast.success("Balance adjusted", { description: `${type?.name}: ${res.data.balanceBefore / 2} → ${res.data.balanceAfter / 2} days` });
                setOpen(false);
                router.refresh();
              })
            }
          >
            {pending && <Spinner data-icon="inline-start" />}
            {direction === "add" ? "Add" : "Deduct"} {Number(days) || 0} {Number(days) === 1 ? "day" : "days"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
