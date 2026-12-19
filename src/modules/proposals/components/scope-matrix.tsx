"use client";

import { useMemo, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { setEstimatesAction, setTierScopeAction } from "../actions";
import { CLASSIFICATION_LABEL, PRIORITY_LABEL, formatDays, parseDaysToTenths, type ScopeGroup } from "../model";
import { useAction } from "./use-action";

interface MatrixTier {
  id: string;
  name: string;
  scopeBlockIds: string[];
  overheadTenths: number;
}

const PRIORITY_TONE: Record<string, string> = {
  must: "text-ink",
  should: "text-ink-muted",
  could: "text-ink-muted",
  wont: "text-ink-muted",
};

/**
 * Scope & effort matrix (PROP-01): rows are the baseline's requirements grouped by module,
 * columns are tiers. Ticking a box puts a requirement in that tier; the effort column is the
 * person-day estimate shared by every tier that includes it. Changes save immediately.
 */
export function ScopeMatrix({
  proposalId,
  groups,
  tiers: initialTiers,
  estimates: initialEstimates,
  canEdit,
}: {
  proposalId: string;
  groups: ScopeGroup[];
  tiers: MatrixTier[];
  estimates: Record<string, { effortTenths: number; note: string }>;
  canEdit: boolean;
}) {
  const { run } = useAction();
  const [scope, setScope] = useState<Record<string, Set<string>>>(() => Object.fromEntries(initialTiers.map((t) => [t.id, new Set(t.scopeBlockIds)])));
  const [effort, setEffort] = useState<Record<string, number | undefined>>(() => Object.fromEntries(Object.entries(initialEstimates).map(([k, v]) => [k, v.effortTenths])));
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [invalid, setInvalid] = useState<Set<string>>(new Set());

  const toggle = async (tierId: string, blockIds: string[], include: boolean) => {
    const before = new Set(scope[tierId]);
    setScope((s) => {
      const next = new Set(s[tierId]);
      for (const id of blockIds) {
        if (include) next.add(id);
        else next.delete(id);
      }
      return { ...s, [tierId]: next };
    });
    const r = await run(setTierScopeAction, { tierId, blockIds, include });
    if (!r.ok) setScope((s) => ({ ...s, [tierId]: before }));
  };

  const commitEffort = async (blockId: string) => {
    const raw = drafts[blockId];
    if (raw === undefined) return;
    const trimmed = raw.trim();
    const tenths = trimmed === "" ? null : parseDaysToTenths(trimmed);
    if (trimmed !== "" && tenths === null) {
      setInvalid((s) => new Set(s).add(blockId));
      return;
    }
    setInvalid((s) => {
      const n = new Set(s);
      n.delete(blockId);
      return n;
    });
    if ((tenths ?? undefined) === effort[blockId]) {
      setDrafts(({ [blockId]: _, ...rest }) => rest);
      return;
    }
    const prev = effort[blockId];
    setEffort((e) => ({ ...e, [blockId]: tenths ?? undefined }));
    setDrafts(({ [blockId]: _, ...rest }) => rest);
    const r = await run(setEstimatesAction, { proposalId, entries: [{ blockId, effortTenths: tenths }] });
    if (!r.ok) setEffort((e) => ({ ...e, [blockId]: prev }));
  };

  const totals = useMemo(
    () =>
      initialTiers.map((t) => {
        let req = 0;
        let missing = 0;
        for (const id of scope[t.id] ?? []) {
          const e = effort[id];
          if (e === undefined) missing += 1;
          else req += e;
        }
        return { id: t.id, req, missing, count: scope[t.id]?.size ?? 0, total: req + t.overheadTenths, overhead: t.overheadTenths };
      }),
    [initialTiers, scope, effort],
  );

  const colTemplate = `minmax(16rem,1fr) 6.5rem repeat(${initialTiers.length}, 5.5rem)`;

  return (
    <div className="overflow-x-auto slab">
      <div role="table" aria-label="Scope and effort by version" className="min-w-[40rem] text-body">
        <div role="rowgroup" className="sticky top-0 z-10 border-b border-line bg-slab">
          <div role="row" className="grid items-end gap-x-3 px-4 py-3" style={{ gridTemplateColumns: colTemplate }}>
            <span role="columnheader" className="text-micro text-ink-muted">
              Requirement
            </span>
            <span role="columnheader" className="text-right text-micro text-ink-muted">
              Effort (days)
            </span>
            {initialTiers.map((t) => (
              <span role="columnheader" key={t.id} className="text-center font-display kw-sub tracking-tight">
                {t.name}
              </span>
            ))}
          </div>
        </div>

        {groups.map((g) => {
          const ids = g.items.map((i) => i.blockId);
          const groupEffort = ids.reduce((s, id) => s + (effort[id] ?? 0), 0);
          return (
            <div role="rowgroup" key={g.id} className="border-b border-line last:border-0">
              <div role="row" className="grid items-center gap-x-3 bg-slab-2/60 px-4 py-2" style={{ gridTemplateColumns: colTemplate }}>
                <span role="rowheader" className="min-w-0">
                  <span className="font-medium">{g.title}</span>
                  {g.classification && <span className="ml-2 text-cell text-ink-muted">{CLASSIFICATION_LABEL[g.classification]}</span>}
                  <span className="ml-2 text-cell text-ink-muted">{g.items.length} item{g.items.length === 1 ? "" : "s"}</span>
                </span>
                <span role="cell" className="tabular text-right text-cell text-ink-muted">
                  {formatDays(groupEffort)}
                </span>
                {initialTiers.map((t) => {
                  const inScope = ids.filter((id) => scope[t.id]?.has(id)).length;
                  const state = inScope === 0 ? false : inScope === ids.length ? true : ("indeterminate" as const);
                  return (
                    <span role="cell" key={t.id} className="flex justify-center">
                      <Checkbox
                        checked={state}
                        disabled={!canEdit}
                        aria-label={`${g.title} in ${t.name}: ${inScope} of ${ids.length} included`}
                        onCheckedChange={() => toggle(t.id, ids, state !== true)}
                      />
                    </span>
                  );
                })}
              </div>
              {g.items.map((i) => {
                const draft = drafts[i.blockId];
                const value = draft ?? (effort[i.blockId] !== undefined ? formatDays(effort[i.blockId]!) : "");
                return (
                  <div role="row" key={i.blockId} className="grid items-center gap-x-3 px-4 py-1.5 fine:hover:bg-slab-2" style={{ gridTemplateColumns: colTemplate }}>
                    <span role="rowheader" className="flex min-w-0 items-baseline gap-2">
                      <span className="tabular w-[7.5rem] shrink-0 text-cell text-ink-muted">{i.reqKey ?? "Unkeyed"}</span>
                      <span className="min-w-0 truncate" title={i.title}>
                        {i.title}
                      </span>
                      <span className={cn("shrink-0 text-cell", PRIORITY_TONE[i.priority])}>{PRIORITY_LABEL[i.priority]}</span>
                    </span>
                    <span role="cell" className="flex justify-end">
                      {canEdit ? (
                        <Input
                          inputMode="decimal"
                          aria-label={`Effort in person-days for ${i.reqKey ?? i.title}`}
                          aria-invalid={invalid.has(i.blockId) || undefined}
                          className={cn("tabular h-7 w-20 text-right", effort[i.blockId] === undefined && draft === undefined && "border-dashed")}
                          placeholder="—"
                          value={value}
                          onChange={(e) => setDrafts((d) => ({ ...d, [i.blockId]: e.target.value }))}
                          onBlur={() => commitEffort(i.blockId)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                            if (e.key === "Escape") setDrafts(({ [i.blockId]: _, ...rest }) => rest);
                          }}
                        />
                      ) : (
                        <span className="tabular text-ink-muted">{value || "—"}</span>
                      )}
                    </span>
                    {initialTiers.map((t) => (
                      <span role="cell" key={t.id} className="flex justify-center">
                        <Checkbox
                          checked={scope[t.id]?.has(i.blockId) ?? false}
                          disabled={!canEdit}
                          aria-label={`${i.reqKey ?? i.title} in ${t.name}`}
                          onCheckedChange={(v) => toggle(t.id, [i.blockId], v === true)}
                        />
                      </span>
                    ))}
                  </div>
                );
              })}
            </div>
          );
        })}

        <div role="rowgroup" className="border-t border-line-strong bg-surface">
          {[
            { label: "Requirements in scope", get: (x: (typeof totals)[number]) => String(x.count) },
            { label: "Estimated effort", get: (x: (typeof totals)[number]) => formatDays(x.req) },
            { label: "Delivery overhead", get: (x: (typeof totals)[number]) => formatDays(x.overhead) },
          ].map((row) => (
            <div role="row" key={row.label} className="grid items-center gap-x-3 px-4 py-1.5 text-cell" style={{ gridTemplateColumns: colTemplate }}>
              <span role="rowheader" className="text-ink-muted">
                {row.label}
              </span>
              <span role="cell" />
              {totals.map((x) => (
                <span role="cell" key={x.id} className="tabular text-center">
                  {row.get(x)}
                </span>
              ))}
            </div>
          ))}
          <div role="row" className="grid items-center gap-x-3 px-4 pt-1.5 pb-3" style={{ gridTemplateColumns: colTemplate }}>
            <span role="rowheader" className="font-medium">
              Total person-days
            </span>
            <span role="cell" />
            {totals.map((x) => (
              <span role="cell" key={x.id} className="text-center">
                <span className="tabular block kw-sub kw-sub--dense">{formatDays(x.total)}</span>
                {x.missing > 0 && <span className="block text-micro text-warn">{x.missing} unestimated</span>}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
