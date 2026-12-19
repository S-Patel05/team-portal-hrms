"use client";

import { useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, Download, History, Lock, ShieldAlert, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/shell/empty-state";
import { ErrorState } from "@/components/shell/error-state";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { KeyValueGrid } from "@/components/shell/key-value-grid";
import { UserAvatar } from "@/components/shell/user-avatar";
import { FormField, NativeSelect } from "@/modules/org/components/form-bits";
import { formatInstantDate } from "@/platform/time/format";
import { cn } from "@/lib/utils";
import { exportAuditCsvAction, queryAuditLogAction } from "../actions";
import { AUDIT_AREAS, describeAction, recordWords } from "../labels";

type Filters = {
  actorId: string;
  entityType: string;
  entityId: string;
  action: string;
  from: string;
  to: string;
  sensitivity: "" | "sensitive" | "normal";
  outcome: "" | "success" | "denied" | "failure";
  q: string;
  area: string;
};
type Result = Extract<Awaited<ReturnType<typeof queryAuditLogAction>>, { ok: true }>["data"];
type Row = Result["rows"][number];

const EMPTY: Filters = { actorId: "", entityType: "", entityId: "", action: "", from: "", to: "", sensitivity: "", outcome: "", q: "", area: "" };

function clean(f: Filters) {
  return {
    actorId: f.actorId || null,
    entityType: f.entityType || null,
    entityId: f.entityId.trim() || null,
    action: f.action.trim() || null,
    from: f.from || null,
    to: f.to || null,
    sensitivity: f.sensitivity || null,
    outcome: f.outcome || null,
    q: f.q.trim() || null,
    area: f.area || null,
  };
}

const dayKey = (d: Date | string, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(d));

function dayHeading(key: string, tz: string): string {
  const today = dayKey(new Date(), tz);
  const yesterday = dayKey(new Date(Date.now() - 86_400_000), tz);
  if (key === today) return "Today";
  if (key === yesterday) return "Yesterday";
  return formatInstantDate(`${key}T12:00:00Z`, "UTC", "long");
}

/** "Nora Castillo changed someone’s role · Leah Fischer" — the line a person can read aloud. */
function Sentence({ r }: { r: Row }) {
  return (
    <>
      <span className="font-semibold text-ink">{r.actorName ?? "System"}</span> <span className="text-ink">{describeAction(r.action)}</span>
      {/* "Ivy opened their own salary slip", not "… for Ivy A": the record is the person themself. */}
      {r.entityName && r.entityName !== r.actorName && (
        <>
          {" "}
          <span className="text-ink-2">for</span> <span className="font-medium text-ink">{r.entityName}</span>
        </>
      )}
    </>
  );
}

/**
 * Audit log (DIRECTION-V3 §15, SURFACE-GUIDE §15): plain sentences with faces, grouped by day; filters
 * by person, area and date (with the exact fields under "More filters"); each entry opens in place to
 * the details an admin needs, where the event code lives. Read-only: nothing here can be edited.
 */
export function AuditView({
  options,
  initial,
  timeZone,
}: {
  options: { actions: string[]; entityTypes: string[]; actors: { id: string; name: string }[] };
  initial: Partial<Filters>;
  timeZone: string;
}) {
  const [draft, setDraft] = useState<Filters>({ ...EMPTY, ...initial });
  const [applied, setApplied] = useState<Filters>({ ...EMPTY, ...initial });
  const [exporting, setExporting] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [more, setMore] = useState(Boolean(initial.entityType || initial.entityId || initial.action || initial.outcome));

  const query = useInfiniteQuery({
    queryKey: ["audit", clean(applied)],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }): Promise<Result> => {
      const r = await queryAuditLogAction({ filters: clean(applied), cursor: pageParam });
      if (!r.ok) throw new Error(r.error.message);
      return r.data;
    },
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows: Row[] | null = query.data ? query.data.pages.flatMap((p) => p.rows) : null;
  const error = query.isError ? query.error.message : null;
  const loadingMore = query.isFetchingNextPage;
  const groups = useMemo(() => {
    const m = new Map<string, Row[]>();
    for (const r of rows ?? []) {
      const k = dayKey(r.occurredAt, timeZone);
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()];
  }, [rows, timeZone]);

  const exportCsv = async () => {
    setExporting(true);
    const r = await exportAuditCsvAction({ filters: clean(applied) });
    setExporting(false);
    if (!r.ok) return toast.error(r.error.message);
    const blob = new Blob([`﻿${r.data.csv}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = r.data.filename;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Audit log downloaded", { description: `${r.data.rows} entries. The download itself is now in the log.` });
  };

  const apply = (next: Filters) => {
    setOpen(null);
    setDraft(next);
    setApplied(next);
  };
  const set = (k: keyof Filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setDraft((d) => ({ ...d, [k]: e.target.value }));
  const setNow = (k: keyof Filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => apply({ ...draft, [k]: e.target.value });
  const active = Object.entries(applied).filter(([, v]) => v);

  return (
    <div className="kw-settle space-y-5" style={{ "--i": 1 } as React.CSSProperties}>
      <form
        className="kw-card space-y-4 p-4 md:p-5"
        aria-label="Filter the audit log"
        onSubmit={(e) => {
          e.preventDefault();
          apply(draft);
        }}
      >
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Area">
          {[{ key: "", label: "Everything" }, ...AUDIT_AREAS].map((a) => (
            <button
              key={a.key || "all"}
              type="button"
              aria-pressed={applied.area === a.key}
              onClick={() => apply({ ...draft, area: a.key })}
              className={cn(
                "kw-press inline-flex h-9 items-center rounded-full border px-3.5 text-ui font-medium coarse:h-11",
                applied.area === a.key ? "border-transparent bg-action-tint text-action-tint-ink" : "border-line-strong bg-surface text-ink-2 fine:hover:bg-raised fine:hover:text-ink",
              )}
            >
              {a.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,0.8fr)]">
          <FormField label="Search" htmlFor="au-q">
            <Input id="au-q" type="search" enterKeyHint="search" value={draft.q} onChange={set("q")} placeholder="A name, or what happened" />
          </FormField>
          <FormField label="Who did it" htmlFor="au-actor">
            <NativeSelect id="au-actor" value={draft.actorId} onChange={setNow("actorId")}>
              <option value="">Anyone</option>
              {options.actors.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField label="From" htmlFor="au-from">
            <Input id="au-from" type="date" value={draft.from} onChange={setNow("from")} />
          </FormField>
          <FormField label="To" htmlFor="au-to">
            <Input id="au-to" type="date" value={draft.to} min={draft.from || undefined} onChange={setNow("to")} />
          </FormField>
        </div>
        {more && (
          <div id="au-more" className="grid grid-cols-1 gap-3 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-4">
            <FormField label="Kind of record" htmlFor="au-entity">
              <NativeSelect id="au-entity" value={draft.entityType} onChange={setNow("entityType")}>
                <option value="">Any record</option>
                {options.entityTypes.map((t) => (
                  <option key={t} value={t}>
                    {recordWords(t).replace(/^./, (c) => c.toUpperCase())}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label="Result" htmlFor="au-out">
              <NativeSelect id="au-out" value={draft.outcome} onChange={setNow("outcome")}>
                <option value="">Any result</option>
                <option value="success">It worked</option>
                <option value="denied">Stopped: no permission</option>
                <option value="failure">Failed</option>
              </NativeSelect>
            </FormField>
            <FormField label="Private information" htmlFor="au-sens">
              <NativeSelect id="au-sens" value={draft.sensitivity} onChange={setNow("sensitivity")}>
                <option value="">All entries</option>
                <option value="sensitive">Only private information (pay, bank, documents)</option>
                <option value="normal">Everything else</option>
              </NativeSelect>
            </FormField>
            <FormField label="Event" htmlFor="au-action" description="Pick from the list, or end a code with * for a group.">
              <Input id="au-action" value={draft.action} onChange={set("action")} list="au-actions" placeholder="Any event" />
              <datalist id="au-actions">
                {options.actions.map((a) => (
                  <option key={a} value={a}>
                    {describeAction(a)}
                  </option>
                ))}
              </datalist>
            </FormField>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="outline">
            Search
          </Button>
          <Button type="button" variant="ghost" aria-expanded={more} aria-controls="au-more" onClick={() => setMore((m) => !m)}>
            <SlidersHorizontal data-icon="inline-start" />
            {more ? "Fewer filters" : "More filters"}
          </Button>
          {active.length > 0 && (
            <Button type="button" variant="ghost" onClick={() => apply(EMPTY)}>
              Clear {active.length === 1 ? "filter" : `${active.length} filters`}
            </Button>
          )}
          <span className="flex-1" />
          <Button type="button" variant="outline" onClick={exportCsv} disabled={exporting || !rows?.length}>
            {exporting ? <Spinner data-icon="inline-start" /> : <Download data-icon="inline-start" />}
            Download CSV
          </Button>
        </div>
        {!rows?.length && !query.isPending && <p className="text-meta text-ink-2">Nothing to download for these filters.</p>}
      </form>

      {error ? (
        <ErrorState title="Couldn’t load the audit log" description={`${error} Your filters are kept.`} onRetry={() => void query.refetch()} />
      ) : rows === null ? (
        <div className="kw-card p-2" aria-busy="true" aria-label="Loading audit entries">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-3.5">
              <span className="kw-bar size-8 rounded-full" />
              <span className="flex-1 space-y-2">
                <span className="kw-bar block" style={{ width: `${45 + ((i * 13) % 35)}%` }} />
                <span className="kw-bar block w-1/4" />
              </span>
              <span className="kw-bar w-16" />
            </div>
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={History}
          hue="slate"
          title={active.length ? "No entries match these filters." : "Nothing has been recorded yet."}
          description={active.length ? "Try a wider date range, or clear a filter." : "Every change to people, pay, access and settings, and every look at private information, is recorded here."}
          action={
            active.length ? (
              <Button variant="outline" onClick={() => apply(EMPTY)}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {groups.map(([key, list]) => (
            <section key={key} aria-labelledby={`au-day-${key}`} className="space-y-2">
              <h2 id={`au-day-${key}`} className="text-meta font-semibold text-ink-2">
                {dayHeading(key, timeZone)} <span className="tabular font-normal">· {list.length === 1 ? "1 entry" : `${list.length} entries`}</span>
              </h2>
              <ul className="kw-card flex flex-col p-1.5">
                {list.map((r, i) => {
                  const expanded = open === r.id;
                  return (
                    <li key={r.id} className={cn(i > 0 && "border-t border-line")}>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-controls={`au-detail-${r.id}`}
                        onClick={() => setOpen(expanded ? null : r.id)}
                        className={cn("flex min-h-14 w-full items-start gap-3 rounded-[var(--r-tile)] px-3 py-3 text-left fine:hover:bg-raised", expanded && "bg-raised")}
                      >
                        <UserAvatar name={r.actorName ?? "System"} size="sm" className="mt-0.5" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-row [text-wrap:pretty]">
                            <Sentence r={r} />
                          </span>
                          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-2">
                            {r.impersonatorName && <span>While {r.impersonatorName} was viewing as them</span>}
                            {r.onBehalfOfName && <span>For {r.onBehalfOfName}</span>}
                            {r.outcome === "denied" && (
                              <StatusBadge tone="bad" size="sm">
                                Stopped
                              </StatusBadge>
                            )}
                            {r.outcome === "failure" && (
                              <StatusBadge tone="bad" size="sm">
                                Failed
                              </StatusBadge>
                            )}
                            {r.sensitivity === "sensitive" && (
                              <span className="inline-flex items-center gap-1">
                                <Lock aria-hidden className="size-3.5" /> Private information
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="tabular flex shrink-0 items-center gap-1.5 pt-0.5 text-meta text-ink-2">
                          <DateTimeText value={r.occurredAt} timeZone={timeZone} format="time" />
                          <ChevronDown aria-hidden className={cn("size-4 text-ink-3", expanded && "rotate-180")} />
                        </span>
                      </button>
                      {expanded && (
                        <div id={`au-detail-${r.id}`} className="grid grid-cols-1 gap-x-8 gap-y-4 px-3 pt-1 pb-4 sm:pl-14 lg:grid-cols-2">
                          <KeyValueGrid
                            columns={1}
                            items={[
                              { label: "When", value: <DateTimeText value={r.occurredAt} timeZone={timeZone} showZone /> },
                              { label: "Who", value: `${r.actorName ?? "System"}${r.actorType !== "employee" ? ` (${r.actorType})` : ""}` },
                              r.impersonatorName ? { label: "Viewing as, by", value: r.impersonatorName } : null,
                              r.onBehalfOfName ? { label: "On behalf of", value: r.onBehalfOfName } : null,
                              { label: "Record", value: <span className="break-all">{`${recordWords(r.entityType)}${r.entityId ? ` · ${r.entityId}` : ""}`}</span> },
                              { label: "Result", value: r.outcome === "success" ? "It worked" : r.outcome === "denied" ? "Stopped: no permission" : "Failed" },
                              { label: "Event code", value: <code className="text-meta break-all">{r.action}</code> },
                              { label: "IP address", value: r.ipAddress },
                              { label: "Browser", value: r.userAgent ? <span className="text-meta break-all">{r.userAgent}</span> : null },
                              { label: "Request id", value: r.requestId ? <span className="break-all">{r.requestId}</span> : null },
                            ].filter((x): x is NonNullable<typeof x> => x !== null)}
                          />
                          <div className="min-w-0">
                            <p className="mb-1.5 flex items-center gap-1.5 text-meta text-ink-2">
                              <ShieldAlert aria-hidden className="size-4" /> What changed: field names and ids only. Values are never stored.
                            </p>
                            <pre className="max-h-64 overflow-auto rounded-[var(--r-control)] bg-raised p-3 text-meta whitespace-pre-wrap text-ink">{JSON.stringify(r.meta, null, 2)}</pre>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-meta text-ink-2">
            <span className="tabular">
              {rows.length} entries shown. Nothing in the audit log can be edited or deleted.
            </span>
            {query.hasNextPage && (
              <Button variant="outline" onClick={() => void query.fetchNextPage()} disabled={loadingMore}>
                {loadingMore && <Spinner data-icon="inline-start" />}
                Show older entries
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
