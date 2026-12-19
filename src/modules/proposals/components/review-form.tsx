"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { submitReviewAction } from "../actions";
import { personDays } from "../model";
import { useAction } from "./use-action";

type Tri = "yes" | "no" | "unsure";
const toBool = (v: Tri): boolean | null => (v === "yes" ? true : v === "no" ? false : null);

function TriToggle({ value, onChange, label }: { value: Tri; onChange: (v: Tri) => void; label: string }) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" value={value} onValueChange={(v) => v && onChange(v as Tri)} aria-label={label}>
      <ToggleGroupItem value="yes">Yes</ToggleGroupItem>
      <ToggleGroupItem value="no">No</ToggleGroupItem>
      <ToggleGroupItem value="unsure">Not sure</ToggleGroupItem>
    </ToggleGroup>
  );
}

/** PROP-05: a dev judges each tier's effort and timeline on the pricing-free copy, then gives a verdict. */
export function ReviewForm({
  reviewId,
  tiers,
  instructions,
}: {
  reviewId: string;
  tiers: { id: string; name: string; weeks: number; effortTenths: number }[];
  instructions: string;
}) {
  const { run, pending, fieldError } = useAction();
  const [fb, setFb] = useState(() => Object.fromEntries(tiers.map((t) => [t.id, { effort: "yes" as Tri, timeline: "yes" as Tri, note: "" }])));
  const [verdict, setVerdict] = useState<"approved" | "changes_requested">("approved");
  const [summary, setSummary] = useState("");

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          submitReviewAction,
          {
            reviewId,
            verdict,
            summary,
            tierFeedback: tiers.map((t) => ({ tierId: t.id, effortOk: toBool(fb[t.id].effort), timelineOk: toBool(fb[t.id].timeline), note: fb[t.id].note })),
          },
          { success: "Review submitted. The manager has been told." },
        );
      }}
    >
      {instructions && (
        <p className="text-cell text-ink">
          <span className="text-ink-muted">Focus · </span>
          {instructions}
        </p>
      )}
      <div className="border-y border-line divide-y divide-line">
        {tiers.map((t) => (
          <fieldset key={t.id} className="grid min-w-0 gap-3 p-4 md:grid-cols-[10rem_minmax(0,1fr)]">
            <legend className="sr-only">{t.name}</legend>
            <div aria-hidden>
              <p className="font-medium">{t.name}</p>
              <p className="tabular text-cell text-ink-muted">
                {t.weeks} weeks · {personDays(t.effortTenths)}
              </p>
            </div>
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-cell text-ink-muted">Effort enough?</span>
                  <TriToggle label={`${t.name}: is the effort enough?`} value={fb[t.id].effort} onChange={(v) => setFb((s) => ({ ...s, [t.id]: { ...s[t.id], effort: v } }))} />
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-cell text-ink-muted">Timeline realistic?</span>
                  <TriToggle label={`${t.name}: is the timeline realistic?`} value={fb[t.id].timeline} onChange={(v) => setFb((s) => ({ ...s, [t.id]: { ...s[t.id], timeline: v } }))} />
                </div>
              </div>
              <Textarea
                aria-label={`${t.name}: notes`}
                placeholder="Risks, missing work, what you would change"
                rows={2}
                value={fb[t.id].note}
                onChange={(e) => setFb((s) => ({ ...s, [t.id]: { ...s[t.id], note: e.target.value } }))}
                maxLength={2000}
              />
            </div>
          </fieldset>
        ))}
      </div>
      <fieldset className="space-y-2">
        <legend className="text-ui">Verdict</legend>
        <RadioGroup value={verdict} onValueChange={(v) => setVerdict(v as typeof verdict)} className="grid gap-2 sm:grid-cols-2">
          <Label className="flex items-start gap-3 rounded-lg border border-line px-3 py-2.5 font-normal transition-colors duration-(--dur-ui) ease-out fine:hover:border-line-strong fine:hover:bg-slab-2 has-[[data-state=checked]]:border-signal has-[[data-state=checked]]:bg-signal-soft">
            <RadioGroupItem value="approved" className="mt-0.5" />
            <span>
              <span className="block font-medium">Feasible as scoped</span>
              <span className="text-cell text-ink-muted">Each tier can be delivered in its timeline.</span>
            </span>
          </Label>
          <Label className="flex items-start gap-3 rounded-lg border border-line px-3 py-2.5 font-normal transition-colors duration-(--dur-ui) ease-out fine:hover:border-line-strong fine:hover:bg-slab-2 has-[[data-state=checked]]:border-signal has-[[data-state=checked]]:bg-signal-soft">
            <RadioGroupItem value="changes_requested" className="mt-0.5" />
            <span>
              <span className="block font-medium">Needs changes</span>
              <span className="text-cell text-ink-muted">Scope, effort or timeline should change first.</span>
            </span>
          </Label>
        </RadioGroup>
      </fieldset>
      <div className="space-y-1.5">
        <Label htmlFor="review-summary">Summary {verdict === "changes_requested" ? <span className="text-bad">(required)</span> : <span className="font-normal text-ink-muted">(optional)</span>}</Label>
        <Textarea id="review-summary" rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={4000} aria-invalid={fieldError("summary") ? true : undefined} />
        {fieldError("summary") && <p className="text-cell text-bad">{fieldError("summary")}</p>}
      </div>
      <Button type="submit" variant="node" size="lg" disabled={pending}>
        Submit review
      </Button>
    </form>
  );
}
