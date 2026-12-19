"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { StateGlyph } from "@/components/shell/glyphs";
import { StickyActionBar } from "@/components/shell/sticky-action-bar";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { requestDraftAction, saveNarrativeAction } from "../actions";
import { emptyNarrative, findPriceText, narrativeEquals, narrativeLabels, narrativeWordCount, type DocKind, type Narrative, type VersionsMode } from "../model";
import { useAction } from "./use-action";

type Field = { key: string; label: string; hint?: string; rows: number; value: string; set: (v: string) => void };

/** Draft trigger + run status. The run itself happens in the worker; the page refreshes when it lands. */
export function DraftButton({ proposalId, projectId, run: last, hasNarrative }: { proposalId: string; projectId: string; run: { id: string; status: string; error: string | null } | null; hasNarrative: boolean }) {
  const { run, pending } = useAction();
  const active = last && ["queued", "running"].includes(last.status);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant="outline"
        disabled={pending || Boolean(active)}
        onClick={() => run(requestDraftAction, { proposalId }, { success: "AI is drafting the document" })}
      >
        {active ? <Spinner /> : <Sparkles data-icon="inline-start" />}
        {active ? "AI is drafting…" : hasNarrative ? "Redraft with AI" : "Draft with AI"}
      </Button>
      {last && (
        <Link href={`/projects/${projectId}/runs/${last.id}`} className="rounded-xs text-cell text-ink-muted fine:hover:text-ink fine:hover:underline">
          {active ? "Follow the run" : last.status === "failed" ? `Last draft failed${last.error ? `: ${last.error}` : ""}` : last.status === "succeeded" ? "Last draft run" : `Last run ${last.status.replace("_", " ")}`}
        </Link>
      )}
    </div>
  );
}

export function NarrativeEditor({
  proposalId,
  tiers,
  narrative,
  versionNo,
  docKind = "proposal",
  versionsMode = tiers.length > 1 ? "multiple" : "single",
  outOfDate = false,
}: {
  proposalId: string;
  tiers: { key: string; name: string }[];
  narrative: Narrative | null;
  versionNo: number | null;
  docKind?: DocKind;
  versionsMode?: VersionsMode;
  /** The text was written for another setup: saving it unchanged confirms it fits the current one. */
  outOfDate?: boolean;
}) {
  const start = narrative ?? emptyNarrative(tiers.map((t) => t.key), docKind, versionsMode);
  const L = narrativeLabels(docKind, versionsMode);
  const brief = docKind === "brief";
  const { run, pending, error } = useAction();
  const [summary, setSummary] = useState(start.summary);
  const [understanding, setUnderstanding] = useState(start.understanding);
  const [solutions, setSolutions] = useState<Record<string, string>>(() => Object.fromEntries(tiers.map((t) => [t.key, start.solutions[t.key] ?? ""])));
  const [timeline, setTimeline] = useState(start.timeline);
  const [assumptions, setAssumptions] = useState(start.assumptions.join("\n"));
  const [terms, setTerms] = useState(start.terms);
  const [note, setNote] = useState("");

  const current: Narrative = useMemo(
    () => ({ summary, understanding, solutions, timeline, assumptions: assumptions.split("\n").map((a) => a.trim()).filter(Boolean), terms }),
    [summary, understanding, solutions, timeline, assumptions, terms],
  );
  const dirty = !narrativeEquals(current, start, tiers.map((t) => t.key));

  const fields: Field[] = [
    {
      key: "summary",
      label: L.summary,
      hint: brief ? "What this brief covers and why, plainly. No selling." : "Two short paragraphs for the client's decision-maker.",
      rows: 6,
      value: summary,
      set: setSummary,
    },
    { key: "understanding", label: L.understanding, hint: brief ? "How the client works today and what must change, from the specification." : "In the client's terms, grounded in the specification.", rows: 6, value: understanding, set: setUnderstanding },
    ...tiers.map<Field>((t) => ({
      key: `solution-${t.key}`,
      label: tiers.length > 1 ? `${L.solutions}: ${t.name}` : `${L.solutions} (${t.name})`,
      rows: 5,
      value: solutions[t.key] ?? "",
      set: (v: string) => setSolutions((s) => ({ ...s, [t.key]: v })),
    })),
    { key: "timeline", label: L.timeline, hint: "The stage-by-stage timelines are added from the versions automatically.", rows: 4, value: timeline, set: setTimeline },
    { key: "assumptions", label: L.assumptions, hint: brief ? "One per line. The specification's own assumptions are added to the brief automatically." : "One per line.", rows: 6, value: assumptions, set: setAssumptions },
    { key: "terms", label: L.terms, hint: "Written by people only: AI never writes terms. Have a lawyer check them before the client sees them.", rows: 10, value: terms, set: setTerms },
  ];

  return (
    <form
      className="space-y-6"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = await run(
          saveNarrativeAction,
          { proposalId, baseVersionNo: versionNo, sections: current, note: note || undefined },
          { success: (d) => (d.flags.length ? `Saved version ${d.versionNo} with ${d.flags.length} price flag${d.flags.length === 1 ? "" : "s"}` : `Saved version ${d.versionNo}`) },
        );
        if (r.ok) setNote("");
      }}
    >
      {fields.map((f) => {
        const flag = findPriceText(f.value);
        const describedBy = [f.hint ? `${f.key}-hint` : null, flag ? `${f.key}-flag` : null].filter(Boolean).join(" ") || undefined;
        return (
          <div key={f.key} className="space-y-1.5">
            <Label htmlFor={`narrative-${f.key}`}>{f.label}</Label>
            <Textarea
              id={`narrative-${f.key}`}
              rows={f.rows}
              value={f.value}
              onChange={(e) => f.set(e.target.value)}
              aria-describedby={describedBy}
              aria-invalid={flag ? true : undefined}
              className={cn("kw-read", flag && "border-warn")}
            />
            {f.hint && (
              <p id={`${f.key}-hint`} className="text-cell text-ink-muted">
                {f.hint}
              </p>
            )}
            {flag && (
              <p id={`${f.key}-flag`} className="flex items-start gap-1.5 text-cell text-warn">
                <StateGlyph shape="half" color="warn" size={8} className="mt-1.5 shrink-0" />
                Looks like a price: “{flag}”. Prices belong in the Pricing tab, never in the prose.
              </p>
            )}
          </div>
        );
      })}
      <StickyActionBar
        state={
          error?.code === "CONFLICT" ? (
            <span className="text-bad">{error.message}</span>
          ) : dirty ? (
            `Unsaved changes · ${narrativeWordCount(current)} words`
          ) : (
            `${narrativeWordCount(current)} words · ${versionNo ? `version ${versionNo} saved` : "not saved yet"}`
          )
        }
      >
        <Input aria-label="What changed (optional)" placeholder="What changed (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className="h-9 sm:w-64" />
        <Button type="submit" variant="outline" aria-disabled={pending || (!dirty && !outOfDate) || undefined} onClick={(e) => (pending || (!dirty && !outOfDate)) && e.preventDefault()}>
          {!dirty && outOfDate ? "Confirm it fits and save" : "Save version"}
        </Button>
      </StickyActionBar>
    </form>
  );
}
