"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { addTierAction, removeTierAction, updateProposalMetaAction, updateTierAction } from "../actions";
import { MAX_TIERS, MIN_TIERS, OPTION_NAME_MAX_CHARS, formatDays, parseDaysToTenths, personDays, timelineWeeks, versionNameHint } from "../model";
import type { TierDTO } from "../dto";
import { useAction } from "./use-action";

export function ProposalMetaForm({
  proposalId,
  title: initialTitle,
  validUntil: initialValid,
  recommendedTierId,
  tiers,
  canEdit,
  single = false,
  brief = false,
}: {
  proposalId: string;
  title: string;
  validUntil: string | null;
  recommendedTierId: string | null;
  tiers: { id: string; name: string }[];
  canEdit: boolean;
  /** One version: nothing to recommend. */
  single?: boolean;
  /** A Brief states no validity and makes no recommendation. */
  brief?: boolean;
}) {
  const { run, pending, fieldError } = useAction();
  const [title, setTitle] = useState(initialTitle);
  const [validUntil, setValidUntil] = useState(initialValid ?? "");
  const [recommended, setRecommended] = useState(recommendedTierId ?? "none");
  return (
    <form
      className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          updateProposalMetaAction,
          { proposalId, title, validUntil: brief ? null : validUntil || null, recommendedTierId: recommended === "none" ? null : recommended },
          { success: "Details saved" },
        );
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="meta-title">Title</Label>
        <Input id="meta-title" value={title} onChange={(e) => setTitle(e.target.value)} disabled={!canEdit} maxLength={200} />
        {fieldError("title") && <p className="text-cell text-bad">{fieldError("title")}</p>}
      </div>
      {!brief && (
        <div className="space-y-1.5">
          <Label htmlFor="meta-valid">Valid until</Label>
          <Input id="meta-valid" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} disabled={!canEdit} />
        </div>
      )}
      {!single && !brief && <fieldset className="space-y-2 md:col-span-2">
        <legend className="text-ui">Recommended option</legend>
        <RadioGroup value={recommended} onValueChange={setRecommended} disabled={!canEdit} className="flex flex-wrap gap-2">
          {[...tiers, { id: "none", name: "No recommendation" }].map((t) => (
            <Label key={t.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 font-normal transition-colors duration-(--dur-ui) ease-out fine:hover:border-line-strong fine:hover:bg-slab-2 has-[[data-state=checked]]:border-signal has-[[data-state=checked]]:bg-signal-soft">
              <RadioGroupItem value={t.id} /> {t.name}
            </Label>
          ))}
        </RadioGroup>
      </fieldset>}
      {canEdit && (
        <div className="md:col-span-2">
          <Button type="submit" variant="outline" disabled={pending}>
            Save details
          </Button>
        </div>
      )}
    </form>
  );
}

export function TierForm({ tier, canEdit, canRemove, index }: { tier: TierDTO; canEdit: boolean; canRemove: boolean; index?: number }) {
  const { run, pending, fieldError } = useAction();
  const [name, setName] = useState(tier.name);
  const [tagline, setTagline] = useState(tier.tagline);
  const [summary, setSummary] = useState(tier.summary);
  const [phases, setPhases] = useState(tier.phases.map((p) => ({ name: p.name, weeks: String(p.weeks) })));
  const [deliverables, setDeliverables] = useState(tier.deliverables.join("\n"));
  const [overhead, setOverhead] = useState(formatDays(tier.overheadTenths));
  const [overheadNote, setOverheadNote] = useState(tier.overheadNote);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const weeks = timelineWeeks(phases.map((p) => ({ weeks: Number(p.weeks) || 0 })));
  const id = (f: string) => `tier-${tier.id}-${f}`;

  return (
    <section aria-labelledby={id("h")} className={cn("slab", index !== undefined && "kw-settle")} style={index !== undefined ? ({ "--i": index } as React.CSSProperties) : undefined}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <h3 id={id("h")} className="kw-sub">
            {tier.name}
          </h3>
          <p className="tabular text-cell text-ink-muted">
            {tier.scopeBlockIds.length} requirements · {weeks} weeks · {personDays(tier.effort.totalTenths)}
          </p>
        </div>
        {canEdit && canRemove && (
          <Button variant="quiet" size="sm" onClick={() => setConfirmRemove(true)}>
            <Trash2 /> Remove version
          </Button>
        )}
      </header>
      <form
        className="grid gap-5 p-5 lg:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const tenths = parseDaysToTenths(overhead || "0");
          void run(
            updateTierAction,
            {
              tierId: tier.id,
              name,
              tagline,
              summary,
              phases: phases.map((p) => ({ name: p.name, weeks: Math.max(0, Math.round(Number(p.weeks) || 0)) })),
              deliverables: deliverables.split("\n").map((d) => d.trim()).filter(Boolean),
              overheadTenths: tenths ?? -1,
              overheadNote,
            },
            { success: (d) => (d.hint ? `${name} saved. ${d.hint}` : `${name} saved`) },
          );
        }}
      >
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <div className="space-y-1.5">
              <Label htmlFor={id("name")}>Name</Label>
              <Input id={id("name")} value={name} onChange={(e) => setName(e.target.value)} disabled={!canEdit} maxLength={OPTION_NAME_MAX_CHARS} required aria-describedby={id("name-hint")} />
              {fieldError("name") ? (
                <p className="text-cell text-bad">{fieldError("name")}</p>
              ) : (
                <p id={id("name-hint")} className="text-cell text-ink-muted">
                  The client sees this name exactly as you type it. Unique in this document, up to {OPTION_NAME_MAX_CHARS} characters.
                </p>
              )}
              {versionNameHint(name) && (
                <p className="text-cell text-warn" role="status">
                  {versionNameHint(name)}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={id("tagline")}>Subtitle (optional)</Label>
              <Input id={id("tagline")} value={tagline} onChange={(e) => setTagline(e.target.value)} disabled={!canEdit} maxLength={160} placeholder="Must-haves, live and supported" aria-describedby={id("tagline-hint")} />
              <p id={id("tagline-hint")} className="text-cell text-ink-muted">
                One line under the name in the document.
              </p>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={id("summary")}>Who it is for and what it leaves out</Label>
            <Textarea id={id("summary")} rows={4} value={summary} onChange={(e) => setSummary(e.target.value)} disabled={!canEdit} maxLength={1200} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={id("deliverables")}>Deliverables</Label>
            <Textarea id={id("deliverables")} rows={6} value={deliverables} onChange={(e) => setDeliverables(e.target.value)} disabled={!canEdit} aria-describedby={id("deliverables-hint")} />
            <p id={id("deliverables-hint")} className="text-cell text-ink-muted">
              One per line.
            </p>
            {fieldError("deliverables") && <p className="text-cell text-bad">{fieldError("deliverables")}</p>}
          </div>
        </div>
        <div className="space-y-4">
          <fieldset className="min-w-0 space-y-2">
            <legend className="text-ui">
              Timeline <span className="tabular font-normal text-ink-muted">· {weeks} weeks</span>
            </legend>
            <ol className="space-y-1.5">
              {phases.map((p, i) => (
                <li key={i} className="flex items-center gap-2">
                  <Input
                    aria-label={`Phase ${i + 1} name`}
                    value={p.name}
                    onChange={(e) => setPhases((ps) => ps.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    disabled={!canEdit}
                    maxLength={60}
                  />
                  <Input
                    aria-label={`${p.name || `Phase ${i + 1}`} weeks`}
                    inputMode="numeric"
                    className="tabular w-20 text-right"
                    value={p.weeks}
                    onChange={(e) => setPhases((ps) => ps.map((x, j) => (j === i ? { ...x, weeks: e.target.value.replace(/[^\d]/g, "") } : x)))}
                    disabled={!canEdit}
                  />
                  <span className="w-6 text-cell text-ink-muted">wk</span>
                  {canEdit && (
                    <Button type="button" variant="quiet" size="icon-sm" aria-label={`Remove ${p.name || "phase"}`} onClick={() => setPhases((ps) => ps.filter((_, j) => j !== i))} disabled={phases.length <= 1}>
                      <Trash2 />
                    </Button>
                  )}
                </li>
              ))}
            </ol>
            {canEdit && phases.length < 12 && (
              <Button type="button" variant="quiet" size="sm" onClick={() => setPhases((ps) => [...ps, { name: "", weeks: "1" }])}>
                <Plus /> Add phase
              </Button>
            )}
            {fieldError("phases") && <p className="text-cell text-bad">{fieldError("phases")}</p>}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-[8rem_minmax(0,1fr)]">
            <div className="space-y-1.5">
              <Label htmlFor={id("overhead")}>Overhead (days)</Label>
              <Input id={id("overhead")} inputMode="decimal" className="tabular text-right" value={overhead} onChange={(e) => setOverhead(e.target.value)} disabled={!canEdit} />
              {fieldError("overheadTenths") && <p className="text-cell text-bad">Enter zero or more days.</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={id("overhead-note")}>What the overhead covers</Label>
              <Input id={id("overhead-note")} value={overheadNote} onChange={(e) => setOverheadNote(e.target.value)} disabled={!canEdit} maxLength={400} placeholder="Project management, QA and release" />
            </div>
          </div>
          {canEdit && (
            <div className="flex justify-end pt-1">
              <Button type="submit" variant="outline" disabled={pending}>
                Save {name || "version"}
              </Button>
            </div>
          )}
        </div>
      </form>
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={`Remove the ${tier.name} version?`}
        description="Its scope and timeline are removed from the document. Any price set for it stays in the pricing history."
        confirmLabel="Remove version"
        destructive
        onConfirm={async () => (await run(removeTierAction, { tierId: tier.id }, { success: `${tier.name} removed` })).ok}
      />
    </section>
  );
}

export function AddTierButton({ proposalId, count, single }: { proposalId: string; count: number; single?: boolean }) {
  const { run, pending } = useAction();
  if (count >= MAX_TIERS || single) return null;
  return (
    <Button variant="outline" disabled={pending} onClick={() => run(addTierAction, { proposalId }, { success: "Version added" })}>
      <Plus data-icon="inline-start" /> Add a version
    </Button>
  );
}

export { MIN_TIERS };
