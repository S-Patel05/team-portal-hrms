"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { raiseChangeRequestAction, updateChangeRequestAction } from "../actions";
import type { ChangeRequestDTO } from "../model/dto";
import { FieldRow } from "./dialogs";
import { useAction } from "./use-action";

type Form = {
  title: string;
  whatChanged: string;
  why: string;
  requestedBySource: "client" | "internal";
  requestedByName: string;
  scopeImpact: "none" | "minor" | "moderate" | "major";
  scopeImpactNote: string;
  timelineImpactDays: string;
  timelineImpactNote: string;
  hasPriceImpact: boolean;
};

const SCOPE: Record<Form["scopeImpact"], string> = {
  none: "None: wording or clarification only",
  minor: "Minor: one requirement or story changes",
  moderate: "Moderate: new requirements in an existing module",
  major: "Major: a new module or a large rework",
};

/**
 * Raise (or edit) a change request: what changed, why, who asked, and the impact on scope
 * and timeline. Price impact is offered only to pricing holders and records a reference;
 * the amount itself lives in the pricing module.
 */
export function ChangeRequestDialog({
  documentId,
  projectId,
  canViewPricing,
  actorName,
  existing,
  trigger,
}: {
  documentId: string;
  projectId: string;
  canViewPricing: boolean;
  actorName: string;
  existing?: ChangeRequestDTO;
  trigger: ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const initial: Form = existing
    ? {
        title: existing.title,
        whatChanged: existing.whatChanged,
        why: existing.why,
        requestedBySource: existing.requestedBySource,
        requestedByName: existing.requestedByName,
        scopeImpact: existing.scopeImpact,
        scopeImpactNote: existing.scopeImpactNote,
        timelineImpactDays: String(existing.timelineImpactDays),
        timelineImpactNote: existing.timelineImpactNote,
        hasPriceImpact: Boolean(existing.priceImpactRef),
      }
    : {
        title: "",
        whatChanged: "",
        why: "",
        requestedBySource: "client",
        requestedByName: "",
        scopeImpact: "minor",
        scopeImpactNote: "",
        timelineImpactDays: "0",
        timelineImpactNote: "",
        hasPriceImpact: false,
      };
  const [f, setF] = useState<Form>(initial);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const { run, pending, fieldError } = useAction();

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setF(initial);
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const payload = {
              documentId,
              title: f.title,
              whatChanged: f.whatChanged,
              why: f.why,
              requestedBySource: f.requestedBySource,
              requestedByName: f.requestedByName,
              scopeImpact: f.scopeImpact,
              scopeImpactNote: f.scopeImpactNote,
              timelineImpactDays: Number(f.timelineImpactDays || 0),
              timelineImpactNote: f.timelineImpactNote,
              ...(canViewPricing ? { hasPriceImpact: f.hasPriceImpact } : {}),
            };
            if (existing) {
              const r = await run(updateChangeRequestAction, { ...payload, crId: existing.id }, { success: `${existing.key} updated` });
              if (r.ok) setOpen(false);
            } else {
              const r = await run(raiseChangeRequestAction, payload, { success: (d) => `${d.key} raised`, refresh: false });
              if (r.ok) {
                setOpen(false);
                router.push(`/projects/${projectId}/specs/${documentId}/changes/${r.data.id}`);
              }
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{existing ? `Edit ${existing.key}` : "Raise a change request"}</DialogTitle>
            <DialogDescription>Say what changes, why, and who asked for it. Once approved, the edited draft becomes the next agreed version.</DialogDescription>
          </DialogHeader>
          <FieldRow label="Change in a few words" htmlFor="cr-title" error={fieldError("title")}>
            <Input id="cr-title" value={f.title} onChange={(e) => set("title", e.target.value)} required minLength={5} maxLength={200} placeholder="Import Foodpanda orders into the POS" />
          </FieldRow>
          <FieldRow label="What changes" htmlFor="cr-what" error={fieldError("whatChanged")}>
            <Textarea id="cr-what" rows={4} value={f.whatChanged} onChange={(e) => set("whatChanged", e.target.value)} required minLength={10} />
          </FieldRow>
          <FieldRow label="Why" htmlFor="cr-why" error={fieldError("why")}>
            <Textarea id="cr-why" rows={3} value={f.why} onChange={(e) => set("why", e.target.value)} required minLength={5} />
          </FieldRow>
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="sr-only">Who requested it</legend>
            <div className="grid gap-1.5">
              <span className="text-sm font-medium" id="cr-source-label">
                Requested by
              </span>
              <RadioGroup
                aria-labelledby="cr-source-label"
                value={f.requestedBySource}
                onValueChange={(v) => {
                  set("requestedBySource", v as Form["requestedBySource"]);
                  if (v === "internal" && !f.requestedByName) set("requestedByName", actorName);
                }}
                className="flex gap-4 pt-1"
              >
                <Label className="flex items-center gap-2 font-normal">
                  <RadioGroupItem value="client" /> The client
                </Label>
                <Label className="flex items-center gap-2 font-normal">
                  <RadioGroupItem value="internal" /> Internal
                </Label>
              </RadioGroup>
            </div>
            <FieldRow label={f.requestedBySource === "client" ? "Client contact" : "Requested by"} htmlFor="cr-by" error={fieldError("requestedByName")}>
              <Input id="cr-by" value={f.requestedByName} onChange={(e) => set("requestedByName", e.target.value)} required minLength={2} placeholder={f.requestedBySource === "client" ? "Name and role" : ""} />
            </FieldRow>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <FieldRow label="Scope impact" htmlFor="cr-scope">
              <Select value={f.scopeImpact} onValueChange={(v) => set("scopeImpact", v as Form["scopeImpact"])}>
                <SelectTrigger id="cr-scope" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(SCOPE) as Form["scopeImpact"][]).map((k) => (
                    <SelectItem key={k} value={k}>
                      {SCOPE[k]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldRow>
            <FieldRow label="Timeline impact (working days)" htmlFor="cr-days" error={fieldError("timelineImpactDays")} hint="Use a negative number if delivery gets earlier.">
              <Input id="cr-days" type="number" inputMode="numeric" min={-365} max={365} value={f.timelineImpactDays} onChange={(e) => set("timelineImpactDays", e.target.value)} />
            </FieldRow>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <FieldRow label="Scope notes" htmlFor="cr-scope-note">
              <Textarea id="cr-scope-note" rows={2} value={f.scopeImpactNote} onChange={(e) => set("scopeImpactNote", e.target.value)} />
            </FieldRow>
            <FieldRow label="Timeline notes" htmlFor="cr-time-note">
              <Textarea id="cr-time-note" rows={2} value={f.timelineImpactNote} onChange={(e) => set("timelineImpactNote", e.target.value)} />
            </FieldRow>
          </div>
          {canViewPricing && (
            <div className="border-y border-line py-3">
              <label className="flex items-start gap-2.5 text-body">
                <Checkbox checked={f.hasPriceImpact} onCheckedChange={(v) => set("hasPriceImpact", v === true)} className="mt-0.5" />
                <span>
                  <span className="flex items-center gap-1.5 font-medium">
                    <Lock className="size-3.5 text-ink-muted" aria-hidden /> This change affects the price
                  </span>
                  <span className="block text-cell text-ink-muted">Visible to pricing holders only. The amount is recorded in the proposal&apos;s pricing, never in the specification.</span>
                </span>
              </label>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="node" disabled={pending}>
              {pending && <Spinner />}
              {existing ? "Save changes" : "Raise change request"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
