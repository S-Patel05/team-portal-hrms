"use client";

import { useState } from "react";
import { Check, CircleHelp, Eye, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { EmptyState } from "@/components/shell/empty-state";
import { useAction } from "@/modules/specs/components/use-action";
import { cn } from "@/lib/utils";
import { findingToQuestionAction, setFindingStatusAction } from "../actions";
import type { FindingDTO } from "../model/dto";

const SEV_TONE: Record<FindingDTO["severity"], StatusTone> = { blocking: "danger", major: "warning", minor: "muted" };
const ORIGIN: Record<FindingDTO["origin"], string> = { lint: "Deterministic check", consistency: "Consistency pass", blind_reader: "Blind reader" };
const KIND: Record<string, string> = {
  contradiction: "Contradiction",
  duplicate: "Duplicate",
  scope_conflict: "Scope conflict",
  classification_mismatch: "Approach mismatch",
  undefined_term: "Undefined term",
  unmeasurable: "Not measurable",
  vague_wording: "Vague wording",
  missing_negative_path: "Missing negative path",
  missing_boundary: "Missing boundary case",
  missing_requirement: "Missing requirement",
  wrong_actor: "Wrong actor",
  not_singular: "More than one behaviour",
  orphan_story: "Story outside a module",
  voice: "Voice",
  commercial_language: "Commercial wording",
  behaviour: "Behaviour",
  data: "Data",
  permission: "Permission",
  integration: "Integration",
  volume: "Volume",
  ui: "Screen",
  error_handling: "Error handling",
  timing: "Timing",
  other: "Other",
};

function NoteDialog({ title, description, label, required, confirm, onSubmit, trigger, initial = "", withBlocking }: { title: string; description: string; label: string; required?: boolean; confirm: string; onSubmit: (v: string, blocking: boolean) => Promise<boolean>; trigger: React.ReactNode; initial?: string; withBlocking?: boolean }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(initial);
  const [blocking, setBlocking] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="finding-note">{label}</Label>
          <Textarea id="finding-note" rows={3} value={value} onChange={(e) => setValue(e.target.value)} />
        </div>
        {withBlocking && (
          <div className="flex items-center gap-2">
            <Switch id="finding-blocking" checked={blocking} onCheckedChange={setBlocking} />
            <Label htmlFor="finding-blocking">Blocking: baseline waits for the answer</Label>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            disabled={busy || (required && !value.trim())}
            onClick={async () => {
              setBusy(true);
              const ok = await onSubmit(value, blocking);
              setBusy(false);
              if (ok) setOpen(false);
            }}
          >
            {busy && <Spinner data-icon="inline-start" />}
            {confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FindingCard({ f, canAct, readerHref }: { f: FindingDTO; canAct: boolean; readerHref: string }) {
  const { run } = useAction();
  return (
    <li className={cn("rounded-xl border bg-card p-4", f.status !== "open" && "opacity-80")}>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone={SEV_TONE[f.severity]}>{f.severity === "blocking" ? "Blocking" : f.severity === "major" ? "Major" : "Minor"}</StatusBadge>
        <span className="text-sm font-medium">{KIND[f.kind] ?? f.kind}</span>
        <span className="text-xs text-muted-foreground">
          {ORIGIN[f.origin]}
          {f.personas.length ? ` · ${f.personas.join(" and ")}` : ""}
          {f.moduleCode ? ` · ${f.moduleCode}` : ""}
        </span>
        {f.status !== "open" && <StatusBadge tone={f.status === "resolved" ? "success" : "muted"}>{f.status === "resolved" ? "Resolved" : "Dismissed"}</StatusBadge>}
        {f.outdated && f.status === "open" && <StatusBadge tone="info" dot={false}>Draft changed since</StatusBadge>}
      </div>
      <p className="mt-2 text-sm">{f.description}</p>
      {f.wouldAssume && (
        <p className="mt-1 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">A developer would assume:</span> {f.wouldAssume}
        </p>
      )}
      {f.suggestedFix && (
        <p className="mt-1 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Suggested fix:</span> {f.suggestedFix}
        </p>
      )}
      {f.questionForClient && (
        <p className="mt-1 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Ask the client:</span> {f.questionForClient}
        </p>
      )}
      <ul className="mt-2 flex flex-wrap gap-1.5">
        {f.blockIds.map((id, i) => (
          <li key={id}>
            <a href={`${readerHref}#block-${id}`} className="inline-flex max-w-72 items-center gap-1 truncate rounded-md border px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
              <Eye className="size-3 shrink-0" aria-hidden />
              <span className="truncate">{f.blockLabels[i]}</span>
            </a>
          </li>
        ))}
      </ul>
      {f.status !== "open" && f.resolutionNote && (
        <p className="mt-2 text-xs text-muted-foreground">
          {f.resolutionNote}
          {f.resolvedByName ? ` · ${f.resolvedByName}` : ""}
        </p>
      )}
      {canAct && (
        <div className="mt-3 flex flex-wrap gap-2">
          {f.status === "open" ? (
            <>
              <Button size="sm" variant="outline" onClick={() => run(setFindingStatusAction, { findingId: f.id, status: "resolved", note: "Fixed in the draft" }, { success: "Marked resolved" })}>
                <Check data-icon="inline-start" />
                Resolved
              </Button>
              <NoteDialog
                title="Turn into an open question"
                description="Adds the question to the specification's open-question register; baseline waits for blocking ones."
                label="Question for the client"
                initial={f.questionForClient || f.description}
                required
                confirm="Add question"
                withBlocking
                onSubmit={async (v, blocking) => (await run(findingToQuestionAction, { findingId: f.id, text: v, blocking }, { success: "Added to the open questions" })).ok}
                trigger={
                  <Button size="sm" variant="outline">
                    <CircleHelp data-icon="inline-start" />
                    Ask the client
                  </Button>
                }
              />
              <NoteDialog
                title="Dismiss this finding"
                description="Dismissed findings stay listed with your reason and are not raised again by later passes."
                label="Why no change is needed"
                required
                confirm="Dismiss"
                onSubmit={async (v) => (await run(setFindingStatusAction, { findingId: f.id, status: "dismissed", note: v }, { success: "Finding dismissed" })).ok}
                trigger={
                  <Button size="sm" variant="ghost">
                    <X data-icon="inline-start" />
                    Dismiss
                  </Button>
                }
              />
            </>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => run(setFindingStatusAction, { findingId: f.id, status: "open" }, { success: "Finding reopened" })}>
              <RotateCcw data-icon="inline-start" />
              Reopen
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/** SPEC-12: what a developer would still have to guess, before baseline. */
export function FindingsList({ findings, canAct, readerHref }: { findings: FindingDTO[]; canAct: boolean; readerHref: string }) {
  const [show, setShow] = useState<"open" | "all">("open");
  const [origin, setOrigin] = useState<"all" | FindingDTO["origin"]>("all");
  const list = findings.filter((f) => (show === "open" ? f.status === "open" : true)).filter((f) => origin === "all" || f.origin === origin);
  const openCount = findings.filter((f) => f.status === "open").length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Status" className="inline-flex rounded-lg border p-0.5">
          {(["open", "all"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={show === v} onClick={() => setShow(v)} className={cn("rounded-md px-3 py-1 text-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring", show === v && "bg-accent font-medium text-foreground")}>
              {v === "open" ? `Open (${openCount})` : `All (${findings.length})`}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Source of the finding" className="inline-flex rounded-lg border p-0.5">
          {(["all", "blind_reader", "consistency", "lint"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={origin === v} onClick={() => setOrigin(v)} className={cn("rounded-md px-2.5 py-1 text-xs text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring", origin === v && "bg-accent font-medium text-foreground")}>
              {v === "all" ? "Every pass" : ORIGIN[v]}
            </button>
          ))}
        </div>
      </div>
      {list.length === 0 ? (
        <EmptyState icon={Check} compact title={findings.length ? "Nothing open here" : "No findings yet"} description={findings.length ? "Every finding in this view is resolved or dismissed." : "Run a review pass: the consistency check and the blind reader list what a developer would still have to guess."} />
      ) : (
        <ul className="space-y-3">
          {list.map((f) => (
            <FindingCard key={f.id} f={f} canAct={canAct} readerHref={readerHref} />
          ))}
        </ul>
      )}
    </div>
  );
}
