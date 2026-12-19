"use client";

import { useState } from "react";
import { PencilLine, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StickyActionBar } from "@/components/shell/sticky-action-bar";
import { useAction } from "@/modules/specs/components/use-action";
import { saveBlueprintAction } from "../actions";
import { blueprintBudget } from "../model/assemble";
import type { BlueprintOutput } from "../model/schemas";

type Basis = "client_stated" | "inferred" | "assumption";
const BASIS_LABEL: Record<Basis, string> = { client_stated: "Client-stated", inferred: "Inferred", assumption: "Assumption" };

function BasisSelect({ value, onChange, label }: { value: Basis; onChange: (v: Basis) => void; label: string }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as Basis)}>
      <SelectTrigger className="w-40" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(Object.keys(BASIS_LABEL) as Basis[]).map((b) => (
          <SelectItem key={b} value={b}>
            {BASIS_LABEL[b]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

type Part = "keep" | "connect" | "automate" | "build";

function PartEditor<K extends Part>({ title, part, bp, set, blank, extra }: { title: string; part: K; bp: BlueprintOutput; set: (patch: Partial<BlueprintOutput>) => void; blank: BlueprintOutput[K]["items"][number]; extra?: (item: BlueprintOutput[K]["items"][number], patch: (p: Partial<BlueprintOutput[K]["items"][number]>) => void, i: number) => React.ReactNode }) {
  const value = bp[part];
  type Item = BlueprintOutput[K]["items"][number];
  const items = value.items as Item[];
  const update = (next: Item[]) => set({ [part]: { ...value, items: next } } as Partial<BlueprintOutput>);
  return (
    <fieldset className="space-y-3 border-t border-line pt-5">
      <legend className="kw-sub float-left mb-3 w-full text-ink">{title}</legend>
      <Textarea aria-label={`${title}: paragraph`} rows={2} value={value.text} onChange={(e) => set({ [part]: { ...value, text: e.target.value } } as Partial<BlueprintOutput>)} />
      {items.map((item, i) => (
        <div key={i} className="flex gap-2 border-t border-line pt-3">
          <div className="min-w-0 flex-1 space-y-2">
            <Input aria-label={`${title}: item ${i + 1}`} value={item.item} onChange={(e) => update(items.map((x, j) => (j === i ? { ...x, item: e.target.value } : x)))} />
            {extra?.(item, (p) => update(items.map((x, j) => (j === i ? { ...x, ...p } : x))), i)}
            <BasisSelect label={`${title}: basis of item ${i + 1}`} value={item.basis} onChange={(basis) => update(items.map((x, j) => (j === i ? { ...x, basis } : x)))} />
          </div>
          <Button type="button" variant="ghost" size="icon" aria-label={`Remove item ${i + 1} from ${title}`} onClick={() => update(items.filter((_, j) => j !== i))}>
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button type="button" variant="quiet" size="sm" onClick={() => update([...items, blank])}>
        <Plus data-icon="inline-start" />
        Add item
      </Button>
    </fieldset>
  );
}

/** ENG-10: edit the Blueprint; saving creates a new version (every version is kept). One column, sticky action bar, Save is the node. */
export function BlueprintEditor({ projectId, initial, onClose }: { projectId: string; initial: BlueprintOutput; onClose: () => void }) {
  const { run, pending } = useAction();
  const [bp, setBp] = useState<BlueprintOutput>(initial);
  const [note, setNote] = useState("");
  const budget = blueprintBudget(bp);
  const set = (patch: Partial<BlueprintOutput>) => setBp((b) => ({ ...b, ...patch }));
  return (
    <form
      className="slab"
      onSubmit={async (e) => {
        e.preventDefault();
        const res = await run(saveBlueprintAction, { projectId, data: bp, note }, { success: (d) => (d.created ? `Saved as version ${d.version}.` : `Nothing changed: still version ${d.version}.`) });
        if (res.ok) onClose();
      }}
    >
      <div className="slab__head">
        <h2 className="kw-sub text-ink">Editing the Blueprint</h2>
        <span className="text-cell text-ink-muted">saving makes a new version</span>
      </div>
      <div className="slab__body max-w-[40rem] space-y-5">
        <div className="grid gap-1.5">
          <Label htmlFor="bp-headline" className="text-ui text-ink">
            Headline
          </Label>
          <Input id="bp-headline" value={bp.headline} onChange={(e) => set({ headline: e.target.value })} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="bp-situation" className="text-ui text-ink">
            Where you are today
          </Label>
          <Textarea id="bp-situation" rows={3} value={bp.situation} onChange={(e) => set({ situation: e.target.value })} />
        </div>
        <PartEditor title="What to keep" part="keep" bp={bp} set={set} blank={{ item: "", basis: "inferred", evidenceId: "" }} />
        <PartEditor title="What to connect" part="connect" bp={bp} set={set} blank={{ item: "", basis: "inferred", evidenceId: "" }} />
        <PartEditor
          title="Where automation or AI fits"
          part="automate"
          bp={bp}
          set={set}
          blank={{ item: "", approach: "rules", humanCheck: "", basis: "inferred", evidenceId: "" }}
          extra={(x, p, i) => (
            <div className="flex flex-wrap gap-2">
              <Select value={x.approach} onValueChange={(v) => p({ approach: v as typeof x.approach })}>
                <SelectTrigger className="w-40" aria-label={`Approach of item ${i + 1}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="rules">Rules</SelectItem>
                  <SelectItem value="ai">AI</SelectItem>
                  <SelectItem value="rules_and_ai">Rules and AI</SelectItem>
                </SelectContent>
              </Select>
              <Input className="min-w-56 flex-1" aria-label={`Where a person decides, item ${i + 1}`} placeholder="Where a person decides" value={x.humanCheck} onChange={(e) => p({ humanCheck: e.target.value })} />
            </div>
          )}
        />
        <PartEditor
          title="What may need building"
          part="build"
          bp={bp}
          set={set}
          blank={{ item: "", condition: "", basis: "inferred", evidenceId: "" }}
          extra={(x, p, i) => <Input aria-label={`Condition that makes item ${i + 1} necessary`} placeholder="Only if …" value={x.condition} onChange={(e) => p({ condition: e.target.value })} />}
        />
        <fieldset className="space-y-3 border-t border-line pt-5">
          <legend className="kw-sub float-left mb-3 w-full text-ink">What still needs discovery</legend>
          {bp.discovery.map((d, i) => (
            <div key={i} className="flex gap-2">
              <Input aria-label={`Discovery item ${i + 1}`} value={d} onChange={(e) => set({ discovery: bp.discovery.map((x, j) => (j === i ? e.target.value : x)) })} />
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove discovery item ${i + 1}`} onClick={() => set({ discovery: bp.discovery.filter((_, j) => j !== i) })}>
                <Trash2 />
              </Button>
            </div>
          ))}
          <Button type="button" variant="quiet" size="sm" onClick={() => set({ discovery: [...bp.discovery, ""] })}>
            <Plus data-icon="inline-start" />
            Add item
          </Button>
        </fieldset>
        <div className="grid gap-1.5 border-t border-line pt-5">
          <Label htmlFor="bp-next" className="text-ui text-ink">
            Proposed next step
          </Label>
          <Textarea id="bp-next" rows={3} value={bp.nextStep} onChange={(e) => set({ nextStep: e.target.value })} />
        </div>
        <div className="grid gap-1.5 border-t border-line pt-5">
          <Label htmlFor="bp-note" className="text-ui text-ink">
            What changed · version note
          </Label>
          <Input id="bp-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Tightened the next step after the call" />
        </div>
      </div>
      <StickyActionBar
        state={
          <span className={budget.issues.length ? "text-warn" : undefined}>
            {budget.total} words{budget.issues.length ? ` · over the one-page budget: ${budget.issues.join("; ")}` : " · within one page"}
          </span>
        }
        className="mt-0 rounded-b-md md:-mx-0 md:px-5"
      >
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="node" disabled={pending}>
          {pending && <Spinner data-icon="inline-start" />}
          Save new version
        </Button>
      </StickyActionBar>
    </form>
  );
}

export function BlueprintEditToggle({ projectId, data, canEdit, children }: { projectId: string; data: BlueprintOutput; canEdit: boolean; children: React.ReactNode }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <BlueprintEditor projectId={projectId} initial={data} onClose={() => setEditing(false)} />;
  return (
    <div className="space-y-3">
      {canEdit && (
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <PencilLine data-icon="inline-start" />
            Edit
          </Button>
        </div>
      )}
      {children}
    </div>
  );
}
