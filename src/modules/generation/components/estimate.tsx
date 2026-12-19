"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { formatMicros } from "@/modules/ai/types";
import type { ActionResult } from "@/platform/http/result";
import { cn } from "@/lib/utils";
import type { EstimateDTO } from "../model/dto";

/** Expected and worst-case cost of a run as ledger rows, compared with the per-run cap and this month's budget. */
export function EstimateSummary({ estimate: e, compact }: { estimate: EstimateDTO; compact?: boolean }) {
  const tone = e.verdict.level === "blocked" ? "text-bad" : e.verdict.level === "warn" ? "text-warn" : "text-ink-muted";
  const shape = e.verdict.level === "blocked" ? "slash" : e.verdict.level === "warn" ? "half" : "hollow";
  const color = e.verdict.level === "blocked" ? "var(--bad)" : e.verdict.level === "warn" ? "var(--warn)" : "var(--ink-muted)";
  return (
    <div className="space-y-3">
      <Ledger>
        <LedgerRow label="AI calls" value={e.estimate.calls} />
        <LedgerRow label="Expected cost" value={formatMicros(e.estimate.expectedMicros)} />
        <LedgerRow label="Worst case" value={formatMicros(e.estimate.worstMicros)} />
        <LedgerRow label="Cap per run" value={e.perRunCapMicros > 0 ? formatMicros(e.perRunCapMicros) : "None"} />
      </Ledger>
      <p className={cn("flex items-start gap-2 text-cell", tone)}>
        <span className="glyph mt-[0.4em]" data-shape={shape} style={{ "--glyph-color": color } as React.CSSProperties} aria-hidden />
        <span>
          {e.verdict.message}
          {e.monthLeftMicros !== null && ` ${formatMicros(e.monthLeftMicros)} of this month’s budget is left.`}
        </span>
      </p>
      {e.simulated && <p className="text-cell text-ink-muted">No AI key is connected, so this run uses the simulated engine: it costs nothing real, but usage is recorded at the real model’s prices so budgets behave the same.</p>}
      {!compact && e.estimate.rows.length > 0 && (
        <details>
          <summary className="inline-flex min-h-8 cursor-pointer items-center text-cell text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline">Cost by call</summary>
          <table className="mt-1 w-full text-cell">
            <thead>
              <tr className="border-b border-line-strong text-left text-micro text-ink-muted">
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Call
                </th>
                <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                  Expected
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  Worst case
                </th>
              </tr>
            </thead>
            <tbody>
              {e.estimate.rows.map((r, i) => (
                <tr key={`${r.label}-${i}`} className="border-t border-line first:border-0">
                  <td className="py-1.5 pr-3 text-ink">{r.label}</td>
                  <td className="tabular py-1.5 pr-3 text-right text-ink">{formatMicros(r.expectedMicros)}</td>
                  <td className="tabular py-1.5 text-right text-ink-muted">{formatMicros(r.worstMicros)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}

/**
 * Button that shows the cost estimate before starting a run, then opens the live run view.
 * The engine still enforces the caps before every call; this is the informed go/no-go.
 * `node` only where this is the screen's one primary action.
 */
export function StartRunButton<I>({
  label,
  title,
  description,
  estimate,
  action,
  input,
  projectId,
  variant = "outline",
  size,
  disabled,
  disabledReason,
  icon,
  openRun = false,
  ack,
}: {
  label: string;
  title: string;
  description: ReactNode;
  estimate: EstimateDTO | null;
  action: (input: I) => Promise<ActionResult<{ runId: string }>>;
  input: I;
  projectId: string;
  /** `default` is kept for callers outside the engine surfaces; it draws as outline. */
  variant?: "node" | "outline" | "quiet" | "default";
  size?: "sm" | "default";
  disabled?: boolean;
  disabledReason?: string;
  icon?: ReactNode;
  openRun?: boolean;
  /** A risk the user must acknowledge; sets `input[field] = true` when ticked. */
  ack?: { label: string; field: string } | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [acked, setAcked] = useState(false);
  const blocked = estimate?.verdict.level === "blocked";
  const start = async () => {
    setBusy(true);
    try {
      const res = await action((ack ? { ...input, [ack.field]: acked } : input) as I);
      if (!res.ok) {
        toast.error(res.error.message);
        return;
      }
      toast.success("Started. You can leave this page; I keep going and you are notified when it finishes.");
      setOpen(false);
      if (openRun) router.push(`/projects/${projectId}/runs/${res.data.runId}`);
      else router.refresh();
    } catch {
      toast.error("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
      <DialogTrigger asChild>
        <Button variant={variant === "default" ? "outline" : variant} size={size} disabled={disabled} aria-disabled={disabled || undefined} title={disabled ? disabledReason : undefined}>
          {icon}
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {estimate ? <EstimateSummary estimate={estimate} /> : <p className="text-body text-ink-muted">No estimate available.</p>}
        {ack && (
          <label className="flex items-start gap-2.5 border-t border-line pt-4 text-body text-ink">
            <input type="checkbox" className="mt-1 size-4 shrink-0 accent-[var(--ink)]" checked={acked} onChange={(e) => setAcked(e.target.checked)} />
            <span>
              <span className="glyph mr-1.5" data-shape="half" style={{ "--glyph-color": "var(--warn)" } as React.CSSProperties} aria-hidden />
              {ack.label}
            </span>
          </label>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="node" onClick={start} disabled={busy || blocked || (Boolean(ack) && !acked)}>
            {busy ? <Spinner data-icon="inline-start" /> : null}
            Start
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
