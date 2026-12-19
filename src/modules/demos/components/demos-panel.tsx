"use client";

import { CircleAlert, Download, MonitorPlay, Plus, RefreshCw, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { EmptyState } from "@/components/shell/empty-state";
import { CLASSIFICATION_LABEL } from "@/modules/specs/model/blocks";
import { useAction } from "@/modules/exports/components/use-action";
import { OutputList, OutputRow, whenText } from "@/modules/exports/components/output-row";
import { demoStatusAction, regenerateDemoAction, requestDemosAction } from "../actions";
import type { DemoDTO, DemoPlanDocument } from "../service";

/** Status words (DIRECTION-V3 §4.4): adjectives, the same six tones as everywhere. */
const STATUS: Record<DemoDTO["status"], { label: string; tone: StatusTone }> = {
  queued: { label: "Waiting", tone: "neutral" },
  generating: { label: "Being made", tone: "info" },
  validating: { label: "Being checked", tone: "info" },
  ready: { label: "Ready", tone: "ok" },
  failed: { label: "Failed", tone: "bad" },
};

interface TierDraft {
  key: string;
  name: string;
  moduleIds: string[];
}

export function GenerateDemosDialog({ projectId, plans, disabled }: { projectId: string; plans: DemoPlanDocument[]; disabled?: boolean }) {
  const { run, pending, error } = useAction();
  const [open, setOpen] = useState(false);
  const [docId, setDocId] = useState(plans[0]?.documentId ?? "");
  const plan = plans.find((p) => p.documentId === docId);
  const [tiers, setTiers] = useState<TierDraft[]>(() => plan?.suggestedTiers ?? []);

  const pickDoc = (id: string) => {
    setDocId(id);
    setTiers(plans.find((p) => p.documentId === id)?.suggestedTiers ?? []);
  };
  const toggle = (ti: number, moduleId: string) =>
    setTiers((ts) => ts.map((t, i) => (i !== ti ? t : { ...t, moduleIds: t.moduleIds.includes(moduleId) ? t.moduleIds.filter((m) => m !== moduleId) : [...t.moduleIds, moduleId] })));
  const invalid = tiers.length === 0 || tiers.some((t) => !t.name.trim() || t.moduleIds.length === 0) || new Set(tiers.map((t) => t.name.trim().toLowerCase())).size !== tiers.length;

  const submit = async () => {
    const r = await run(
      requestDemosAction,
      { projectId, documentId: docId, versionId: plan!.versionId, tiers: tiers.map((t) => ({ ...t, key: t.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || t.key })) },
      { success: (d) => `${d.ids.length} ${d.ids.length === 1 ? "demo" : "demos"} started. Each one is checked in a safe browser before it appears.` },
    );
    if (r.ok) setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={disabled || plans.length === 0}>
          <MonitorPlay data-icon="inline-start" aria-hidden /> Make demos
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Make a demo for each option</DialogTitle>
          <DialogDescription>
            One clickable demo per option, built from the client copy of the latest agreed version. Modules outside an option show as locked, so the client sees what a bigger option adds.
          </DialogDescription>
        </DialogHeader>
        {plan ? (
          <div className="max-h-[60dvh] space-y-4 overflow-y-auto pr-1">
            {plans.length > 1 && (
              <div className="space-y-1.5">
                <Label htmlFor="demo-doc">Specification</Label>
                <Select value={docId} onValueChange={pickDoc}>
                  <SelectTrigger id="demo-doc" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {plans.map((p) => (
                      <SelectItem key={p.documentId} value={p.documentId}>
                        {p.title} · {p.versionLabel}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <p className="text-meta text-ink-2">From {plan.versionLabel}. We suggested options from where the must-have requirements sit. Rename them and tick the modules each one includes.</p>
            <div className="overflow-x-auto">
              <table className="w-full border-y border-line-strong text-ui">
                <caption className="sr-only">Modules included in each option</caption>
                <thead className="border-b border-line-strong">
                  <tr>
                    <th scope="col" className="py-2 pr-3 text-left align-bottom text-label text-ink-2">
                      Module
                    </th>
                    {tiers.map((t, ti) => (
                      <th scope="col" key={ti} className="min-w-32 px-1.5 py-1.5 align-bottom">
                        <div className="flex items-center gap-1">
                          <Input
                            aria-label={`Option ${ti + 1} name`}
                            value={t.name}
                            maxLength={20}
                            onChange={(e) => setTiers((ts) => ts.map((x, i) => (i === ti ? { ...x, name: e.target.value } : x)))}
                            className="h-9 text-ui coarse:h-11"
                          />
                          {tiers.length > 1 && (
                            <Button variant="ghost" size="icon-sm" aria-label={`Remove option ${t.name}`} title="Remove this option" onClick={() => setTiers((ts) => ts.filter((_, i) => i !== ti))}>
                              <X />
                            </Button>
                          )}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {plan.modules.map((m) => (
                    <tr key={m.blockId}>
                      <th scope="row" className="py-2 pr-3 text-left font-normal">
                        <span className="block text-body text-ink">{m.title}</span>
                        <span className="tabular text-meta text-ink-2">
                          {m.classification ? CLASSIFICATION_LABEL[m.classification] : "Not sorted yet"} · {plan.moduleReqCounts[m.blockId] ?? 0} requirements
                        </span>
                      </th>
                      {tiers.map((t, ti) => (
                        <td key={ti} className="px-1.5 py-2 text-center">
                          <Checkbox
                            aria-label={`${m.title} in ${t.name || `option ${ti + 1}`}`}
                            checked={t.moduleIds.includes(m.blockId)}
                            onCheckedChange={() => toggle(ti, m.blockId)}
                            className="mx-auto"
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {tiers.length < 4 && (
              <Button variant="ghost" onClick={() => setTiers((ts) => [...ts, { key: `option-${ts.length + 1}`, name: `Option ${ts.length + 1}`, moduleIds: plan.modules.map((m) => m.blockId) }])}>
                <Plus data-icon="inline-start" aria-hidden /> Add an option
              </Button>
            )}
            {error && (
              <p role="alert" className="flex items-center gap-1.5 text-meta text-bad-ink">
                <CircleAlert className="size-4 shrink-0" aria-hidden /> {error.message}
              </p>
            )}
          </div>
        ) : (
          <p className="text-body text-ink-2">Agree a specification that has module sections first. Demos are made from the agreed version.</p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={pending || !plan || invalid}>
            {pending && <Spinner data-icon="inline-start" />} Make {tiers.length} {tiers.length === 1 ? "demo" : "demos"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Demos as ledger rows (§11.12): a 96px paper thumbnail · option · facts · state · Open / Download / Regenerate. */
export function DemoCards({ projectId, demos, timeZone, readOnly }: { projectId: string; demos: DemoDTO[]; timeZone: string; readOnly: boolean }) {
  const { run, router } = useAction();
  const inflight = useMemo(() => demos.filter((d) => ["queued", "generating", "validating"].includes(d.status)).map((d) => d.id), [demos]);
  useEffect(() => {
    if (!inflight.length) return;
    const t = setInterval(async () => {
      const r = await demoStatusAction({ demoIds: inflight });
      if (r.ok && r.data.some((s) => s.status === "ready" || s.status === "failed")) router.refresh();
    }, 3000);
    return () => clearInterval(t);
  }, [inflight, router]);

  // Newest version per (document, tier) first; older versions listed under it.
  const groups = useMemo(() => {
    const m = new Map<string, DemoDTO[]>();
    for (const d of demos) {
      const k = `${d.documentId}:${d.tierKey}`;
      m.set(k, [...(m.get(k) ?? []), d]);
    }
    return [...m.values()];
  }, [demos]);

  if (demos.length === 0) {
    return (
      <EmptyState
        compact
        icon={MonitorPlay}
        hue="gold"
        title="No demos yet"
        description="Make one clickable demo per option from the agreed specification. Demos use made-up data, work offline, and can go with a client link."
      />
    );
  }
  return (
    <OutputList label="Interactive demos" aria-live="polite">
      {groups.map((versions) => {
        const d = versions[0];
        const live = d.status === "queued" || d.status === "generating" || d.status === "validating";
        const modules = `${d.moduleNames.length} ${d.moduleNames.length === 1 ? "module" : "modules"}${d.lockedModuleNames.length ? `, ${d.lockedModuleNames.length} shown locked` : ""}`;
        return (
          <OutputRow
            key={d.id}
            busy={live}
            lead={
              <span className="relative block h-16 w-24 shrink-0 overflow-hidden rounded-[10px] border border-line bg-sheet shadow-1 max-sm:h-12 max-sm:w-[4.5rem]" aria-hidden>
                {d.status === "ready" && d.hasThumbnail ? (
                  // eslint-disable-next-line @next/next/no-img-element -- authenticated thumbnail route
                  <img src={`/api/demos/${d.id}/thumbnail`} alt="" className="size-full object-cover object-top" loading="lazy" />
                ) : (
                  <span className="grid size-full place-items-center text-a-gold">
                    <MonitorPlay className="size-6" />
                  </span>
                )}
              </span>
            }
            title={
              <>
                {d.tierName} <span className="font-normal text-ink-2">· {d.versionLabel} · demo {d.demoVersion}</span>
              </>
            }
            sentence={
              <>
                <span className="tabular">
                  {modules}
                  {d.validation ? ` · ${d.validation.screens} screens checked, ${d.validation.network.length === 0 ? "nothing sent online" : `${d.validation.network.length} network requests`}` : ""}
                </span>
                <span className="mt-0.5 block text-meta text-ink-3">
                  {d.requestedByName}, {whenText(d.createdAt, timeZone)}
                  {versions.length > 1 && ` · ${versions.length - 1} earlier ${versions.length === 2 ? "version" : "versions"} kept`}
                </span>
              </>
            }
            status={
              <>
                <StatusBadge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</StatusBadge>
                {d.stale && <StatusBadge tone="wait">Out of date</StatusBadge>}
              </>
            }
            actions={
              <>
                {d.status === "ready" && (
                  <>
                    <Button variant="outline" asChild>
                      <Link href={`/projects/${projectId}/exports/demos/${d.id}`}>
                        <MonitorPlay data-icon="inline-start" aria-hidden /> Open
                      </Link>
                    </Button>
                    <Button variant="ghost" size="icon" asChild>
                      <a href={`/api/demos/${d.id}/download`} download aria-label={`Download the ${d.tierName} demo`} title="Download">
                        <Download />
                      </a>
                    </Button>
                  </>
                )}
                {!readOnly && (d.status === "ready" || d.status === "failed") && (
                  <Button
                    variant={d.stale || d.status === "failed" ? "tonal" : "ghost"}
                    onClick={() => run(regenerateDemoAction, { projectId, demoId: d.id, useCurrentBaseline: d.stale }, { success: "Making a new version of this demo." })}
                  >
                    <RefreshCw data-icon="inline-start" aria-hidden /> {d.status === "failed" ? "Try again" : d.stale ? "Update" : "Make again"}
                  </Button>
                )}
                {live && <span className="text-meta text-ink-2">Takes a few minutes</span>}
              </>
            }
          >
            {d.stale && d.status === "ready" && <p className="mt-1 text-meta text-wait-ink">The agreed version changed after this demo was made. Update it before you share it.</p>}
            {d.status === "failed" && d.error && (
              <p className="mt-2 flex items-start gap-2 rounded-[var(--r-tile)] bg-bad-bg px-3 py-2 text-body text-bad-ink">
                <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="line-clamp-3 min-w-0">{d.error}</span>
              </p>
            )}
          </OutputRow>
        );
      })}
    </OutputList>
  );
}
