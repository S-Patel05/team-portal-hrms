"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ClassificationIcon } from "./classification-icon";
import { StatusBadge } from "@/components/shell/status-badge";
import { CLASSIFICATION_LABEL, type Classification } from "@/modules/specs/model/blocks";
import { cn } from "@/lib/utils";
import type { EvidenceDTO, ItemCheckDTO } from "../model/dto";
import type { Understanding } from "../model/schemas";

type Ref = { evidenceId: string; quote: string };

/** Keep / Connect / Automate / Build as its coloured icon plus the word (DIRECTION-V2 §2.4). */
export function ClassificationMark({ value, className }: { value: Classification; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-cell text-ink", className)} title={CLASSIFICATION_LABEL[value]}>
      <ClassificationIcon kind={value} size="sm" />
      {CLASSIFICATION_LABEL[value]}
    </span>
  );
}

/** Provenance chip (award bar 3): the evidence id with its verification state; the quote opens beside it. */
function EvidenceChip({ r, entry, failed }: { r: Ref; entry: EvidenceDTO | undefined; failed: string | null }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "tabular inline-flex h-[1.375rem] items-center gap-1.5 rounded-xs border px-1.5 text-micro transition-[border-color,color] duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring fine:hover:border-ink",
            failed ? "border-line-strong text-warn" : "border-line-strong text-ink-muted",
          )}
          aria-label={`Evidence ${r.evidenceId}${failed ? ", quote not verified" : ", quote verified"}`}
        >
          <span className="glyph" data-shape={failed ? "half" : "tick"} style={{ "--glyph-size": "0.5rem", "--glyph-color": failed ? "var(--warn)" : "var(--ok)" } as React.CSSProperties} aria-hidden />
          {r.evidenceId}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80" align="start">
        {entry ? (
          <div className="space-y-2">
            <p className="text-cell text-ink-muted">
              {entry.kind === "answer" ? "Recorded answer" : "Source"} · {entry.title}
              {entry.locator ? ` · ${entry.locator}` : ""}
            </p>
            <blockquote className="border-l border-line-strong pl-3 text-body text-ink">{r.quote}</blockquote>
            <p className="text-cell text-ink-muted">{entry.clientVoice ? "The client’s own words" : "Team note; cannot back a client-stated requirement"}</p>
            {failed && <p className="text-cell text-warn">Not found in the original text: {failed}</p>}
          </div>
        ) : (
          <p className="text-body text-warn">Evidence {r.evidenceId} no longer exists in the index.</p>
        )}
      </PopoverContent>
    </Popover>
  );
}

function Item({ id, checkId, title, meta, body, evidence, index, checks }: { id: string; checkId?: string; title: string; meta?: React.ReactNode; body?: string; evidence: Ref[]; index: Map<string, EvidenceDTO>; checks: Map<string, ItemCheckDTO> }) {
  const c = checks.get(checkId ?? id);
  const failures = new Map((c?.failures ?? []).map((f) => [f.evidenceId, f.reason]));
  return (
    <li className="border-t border-line py-3 first:border-0">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="tabular text-micro font-normal text-ink-muted">{id}</span>
        <span className="text-body font-medium text-ink">{title}</span>
        {meta}
      </div>
      {body && <p className="mt-0.5 max-w-[68ch] text-cell text-ink-muted">{body}</p>}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {evidence.length === 0 ? (
          <StatusBadge tone="warning">No evidence: treat as unknown</StatusBadge>
        ) : (
          evidence.map((r, i) => <EvidenceChip key={`${r.evidenceId}-${i}`} r={r} entry={index.get(r.evidenceId)} failed={failures.get(r.evidenceId) ?? null} />)
        )}
      </div>
    </li>
  );
}

/** A group of items as a plain heading on a rule, never a slab inside a slab. */
function Group({ title, count, children, empty }: { title: string; count: number; children: React.ReactNode; empty: string }) {
  return (
    <section aria-label={title} className="min-w-0">
      <h3 className="flex items-baseline justify-between gap-3 border-b border-line-strong pb-2 text-ui text-ink">
        {title}
        <span className="tabular text-cell text-ink-muted">{count}</span>
      </h3>
      {count === 0 ? <p className="py-3 text-cell text-ink-muted">{empty}</p> : <ul>{children}</ul>}
    </section>
  );
}

/** ENG-05: the structured understanding, every item traced to verifiable evidence. */
export function UnderstandingView({ data: u, evidence, checks }: { data: Understanding; evidence: EvidenceDTO[]; checks: ItemCheckDTO[] }) {
  const index = new Map(evidence.map((e) => [e.id, e]));
  const byItem = new Map(checks.map((c) => [c.itemId, c]));
  const p = { index, checks: byItem };
  return (
    <div className="slab">
      <div className="slab__body space-y-6">
        <p className="max-w-[68ch] text-body text-ink">{u.projectSummary}</p>
        <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
          <Group title="Goals" count={u.goals.length} empty="No goals found in the sources.">
            {u.goals.map((g) => (
              <Item key={g.id} id={g.id} title={g.statement} body={g.successMeasure ? `How they will know: ${g.successMeasure}` : "No success measure stated yet."} evidence={g.evidence} {...p} />
            ))}
          </Group>
          <Group title="People and roles" count={u.actors.length} empty="No roles found.">
            {u.actors.map((a) => (
              <Item key={a.id} id={a.id} title={a.name} meta={a.headcount ? <span className="text-cell text-ink-muted">{a.headcount}</span> : null} body={a.description} evidence={a.evidence} {...p} />
            ))}
          </Group>
          <Group title="Proposed modules" count={u.modules.length} empty="No modules proposed.">
            {u.modules.map((m) => (
              <Item key={m.id} id={m.code} checkId={m.id} title={m.name} meta={<ClassificationMark value={m.classification} />} body={`${m.purpose} ${m.classificationWhy}`.trim()} evidence={m.evidence} {...p} />
            ))}
          </Group>
          <Group title="Current systems" count={u.currentSystems.length} empty="No current systems named.">
            {u.currentSystems.map((s) => (
              <Item
                key={s.id}
                id={s.id}
                title={s.name}
                meta={<StatusBadge tone={s.disposition === "keep" ? "success" : s.disposition === "connect" ? "info" : s.disposition === "replace" ? "warning" : "muted"}>{s.disposition}</StatusBadge>}
                body={s.usedFor}
                evidence={s.evidence}
                {...p}
              />
            ))}
          </Group>
          <Group title="Data" count={u.dataEntities.length} empty="No data entities found.">
            {u.dataEntities.map((d) => (
              <Item key={d.id} id={d.id} title={d.name} body={[d.keyFields.length ? `Fields: ${d.keyFields.join(", ")}` : "", d.systemOfRecord ? `Lives in: ${d.systemOfRecord}` : ""].filter(Boolean).join(" · ")} evidence={d.evidence} {...p} />
            ))}
          </Group>
          <Group title="Integrations" count={u.integrations.length} empty="No integrations found.">
            {u.integrations.map((i) => (
              <Item key={i.id} id={i.id} title={i.system} meta={<span className="text-cell text-ink-muted">{i.direction.replace("_", "-")}</span>} body={[i.dataExchanged, i.trigger ? `Trigger: ${i.trigger}` : ""].filter(Boolean).join(" · ")} evidence={i.evidence} {...p} />
            ))}
          </Group>
          <Group title="Constraints" count={u.constraints.length} empty="No constraints found.">
            {u.constraints.map((c) => (
              <Item key={c.id} id={c.id} title={c.statement} meta={<StatusBadge tone="neutral">{c.kind}</StatusBadge>} evidence={c.evidence} {...p} />
            ))}
          </Group>
          <Group title="Unknowns and conflicts" count={u.unknowns.length + u.conflicts.length} empty="Nothing unknown was flagged.">
            {u.conflicts.map((x) => (
              <li key={x.id} className="border-t border-line py-3 first:border-0">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="tabular text-micro font-normal text-ink-muted">{x.id}</span>
                  <StatusBadge tone="danger">Conflict</StatusBadge>
                </div>
                <p className="mt-1 max-w-[68ch] text-body text-ink">{x.description}</p>
                <p className="tabular mt-1 text-cell text-ink-muted">{x.evidenceIds.join(", ")}</p>
              </li>
            ))}
            {u.unknowns.map((x) => (
              <li key={x.id} className="border-t border-line py-3 first:border-0">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="tabular text-micro font-normal text-ink-muted">{x.id}</span>
                  <StatusBadge tone={x.impact === "blocking" ? "danger" : x.impact === "important" ? "warning" : "muted"}>{x.impact}</StatusBadge>
                  <span className="text-cell text-ink-muted">{x.area}</span>
                </div>
                <p className="mt-1 max-w-[68ch] text-body text-ink">{x.gap}</p>
              </li>
            ))}
          </Group>
        </div>
        {(u.terms.length > 0 || u.outOfScopeSignals.length > 0) && (
          <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
            <Group title="Terms the client uses" count={u.terms.length} empty="">
              {u.terms.map((t) => (
                <li key={t.term} className="border-t border-line py-2.5 text-body first:border-0">
                  <span className="text-ink">{t.term}</span>
                  <span className="text-ink-muted"> · {t.meaning || "meaning not explained in the sources"}</span>
                </li>
              ))}
            </Group>
            <Group title="Out-of-scope signals" count={u.outOfScopeSignals.length} empty="">
              {u.outOfScopeSignals.map((o, i) => (
                <li key={i} className="border-t border-line py-2.5 text-body text-ink first:border-0">
                  {o.statement}
                  {o.evidenceId && <span className="tabular ml-2 text-cell text-ink-muted">{o.evidenceId}</span>}
                </li>
              ))}
            </Group>
          </div>
        )}
      </div>
    </div>
  );
}
