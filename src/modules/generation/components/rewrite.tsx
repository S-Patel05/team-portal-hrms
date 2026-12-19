"use client";

import { useState } from "react";
import { Check, PenLine, ShieldCheck, Wand2, X } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { DateTimeText } from "@/components/shell/date-time-text";
import { DiffView } from "@/modules/specs/components/diff-view";
import { BlockView } from "@/modules/specs/components/block-view";
import { useAction } from "@/modules/specs/components/use-action";
import { cn } from "@/lib/utils";
import { acceptSuggestionAction, rejectSuggestionAction, requestRewriteAction } from "../actions";
import type { EstimateDTO, SectionOption, SuggestionDTO } from "../model/dto";
import { EstimateSummary } from "./estimate";
import { VerificationSummary } from "./verification";

const STATUS: Record<SuggestionDTO["status"], { label: string; tone: StatusTone }> = {
  pending: { label: "Being written", tone: "info" },
  ready: { label: "Ready to review", tone: "signal" },
  accepted: { label: "Accepted", tone: "success" },
  rejected: { label: "Rejected", tone: "muted" },
  stale: { label: "Out of date", tone: "warning" },
  failed: { label: "Failed", tone: "danger" },
};

export function RewriteRequest({ projectId, documentId, sections, estimate, canEdit, lockReason, initialHeading }: { projectId: string; documentId: string; sections: SectionOption[]; estimate: EstimateDTO; canEdit: boolean; lockReason: string | null; initialHeading?: string }) {
  const router = useRouter();
  const [heading, setHeading] = useState(initialHeading && sections.some((s) => s.headingId === initialHeading) ? initialHeading : (sections.find((s) => s.module)?.headingId ?? sections[0]?.headingId ?? ""));
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const sel = sections.find((s) => s.headingId === heading);
  if (!canEdit) return <p className="text-sm text-muted-foreground">{lockReason ?? "You can read this specification but not change it."}</p>;
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const res = await requestRewriteAction({ projectId, documentId, headingId: heading, instruction });
          if (!res.ok) toast.error(res.error.message);
          else {
            toast.success("Rewrite started");
            setInstruction("");
            router.refresh();
          }
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="rw-section">Section</Label>
        <Select value={heading} onValueChange={setHeading}>
          <SelectTrigger id="rw-section" className="w-full">
            <SelectValue placeholder="Choose a section" />
          </SelectTrigger>
          <SelectContent>
            {sections.map((s) => (
              <SelectItem key={s.headingId} value={s.headingId}>
                {s.level === 2 ? " " : ""}
                {s.number} {s.text}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {sel && sel.humanEdited > 0 && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="size-3.5 text-success" aria-hidden />
            {sel.humanEdited} block{sel.humanEdited === 1 ? " was" : "s were"} edited by a person. The suggestion never replaces them unless you tick them when accepting.
          </p>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="rw-instruction">What should change</Label>
        <Textarea id="rw-instruction" rows={3} value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="For example: let the operations manager switch reminders off for a laid-up vessel, and never send the same reminder twice." />
      </div>
      <EstimateSummary estimate={estimate} compact />
      <div className="flex justify-end">
        <Button type="submit" disabled={busy || !heading || instruction.trim().length < 8 || estimate.verdict.level === "blocked"}>
          {busy ? <Spinner data-icon="inline-start" /> : <Wand2 data-icon="inline-start" />}
          Suggest a rewrite
        </Button>
      </div>
    </form>
  );
}

function SuggestionCard({ s, canEdit, timeZone }: { s: SuggestionDTO; canEdit: boolean; timeZone: string }) {
  const { run, pending } = useAction();
  const protectedChanges = (s.changes ?? []).filter((c) => c.needsOptIn);
  const [overrides, setOverrides] = useState<Set<string>>(new Set());
  const st = STATUS[s.stale ? "stale" : s.status];
  const toggle = (id: string) => setOverrides((o) => {
    const n = new Set(o);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  return (
    <li className="rounded-xl border bg-card shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
            <span className="text-sm font-medium">{s.sectionTitle}</span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">“{s.instruction}”</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {s.requestedByName ?? "Someone"} · <DateTimeText value={s.createdAt} timeZone={timeZone} />
            {s.decidedByName && s.decidedAt && (
              <>
                {" "}
                · {s.status === "accepted" ? "accepted" : "rejected"} by {s.decidedByName}
              </>
            )}
          </p>
        </div>
        {s.status === "pending" && <Spinner aria-label="Being written" />}
      </div>
      {s.error && <p className="px-4 py-3 text-sm text-warning">{s.error}</p>}
      {s.status === "ready" && s.diff && (
        <div className="space-y-4 p-4">
          {s.stale && <p className="rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning">Someone edited this section after the suggestion was made, so it can no longer be accepted. Ask for a new rewrite of the current text.</p>}
          <VerificationSummary rows={s.verification} />
          <DiffView diff={s.diff} labels={{ a: "Current section", b: "Suggested" }} />
          {protectedChanges.length > 0 && (
            <fieldset className="space-y-2 rounded-lg border p-3">
              <legend className="flex items-center gap-1.5 px-1 text-sm font-medium">
                <ShieldCheck className="size-4 text-success" aria-hidden />
                Written or edited by a person: kept unless you tick them
              </legend>
              {protectedChanges.length > 1 && canEdit && !s.stale && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setOverrides(overrides.size === protectedChanges.length ? new Set() : new Set(protectedChanges.map((c) => c.blockId)))}>
                  {overrides.size === protectedChanges.length ? "Keep all of them" : `Take the AI version of all ${protectedChanges.length}`}
                </Button>
              )}
              <ul className="space-y-2">
                {protectedChanges.map((c) => (
                  <li key={c.blockId} className="rounded-md border bg-surface/60 p-2">
                    <label className="flex items-start gap-2 text-sm">
                      <input type="checkbox" className="mt-1 size-4 accent-[var(--signal)]" checked={overrides.has(c.blockId)} onChange={() => toggle(c.blockId)} disabled={!canEdit || s.stale} />
                      <span>
                        Take the AI {c.kind === "removed" ? "removal of" : c.kind === "withdrawn" ? "withdrawal of" : "version of"} this block
                      </span>
                    </label>
                    {c.before && (
                      <div className={cn("mt-2 pl-6 text-sm", c.kind === "removed" && "opacity-75")}>
                        <BlockView block={c.before} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </fieldset>
          )}
          {canEdit && !s.stale && (
            <div className="flex flex-wrap justify-end gap-2">
              <ConfirmDialog
                title="Reject this suggestion?"
                description="The section stays exactly as it is. The suggestion stays in the history."
                confirmLabel="Reject"
                onConfirm={async () => (await run(rejectSuggestionAction, { suggestionId: s.id }, { success: "Suggestion rejected" })).ok}
                trigger={
                  <Button variant="outline">
                    <X data-icon="inline-start" />
                    Reject
                  </Button>
                }
              />
              <Button disabled={pending} onClick={() => run(acceptSuggestionAction, { suggestionId: s.id, overrides: [...overrides] }, { success: (d) => `Accepted: ${d.applied} block${d.applied === 1 ? "" : "s"} updated${d.kept ? `, ${d.kept} human edit${d.kept === 1 ? "" : "s"} kept` : ""}.` })}>
                {pending ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" />}
                Accept into the draft
              </Button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** SPEC-05: rewrites are suggestions; nothing reaches the draft without an explicit accept. */
export function SuggestionList({ suggestions, canEdit, timeZone }: { suggestions: SuggestionDTO[]; canEdit: boolean; timeZone: string }) {
  if (!suggestions.length)
    return (
      <p className="flex items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">
        <PenLine className="size-4" aria-hidden />
        No rewrite suggestions yet. Pick a section and say what should change.
      </p>
    );
  return (
    <ul className="space-y-4">
      {suggestions.map((s) => (
        <SuggestionCard key={s.id} s={s} canEdit={canEdit} timeZone={timeZone} />
      ))}
    </ul>
  );
}
