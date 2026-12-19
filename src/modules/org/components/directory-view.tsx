"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CircleMinus, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataTable, dataTableColumns, type DataTableColumn } from "@/components/shell/data-table";
import { EmptyState } from "@/components/shell/empty-state";
import { PageHeader } from "@/components/shell/page-header";
import { PresenceGlyph } from "@/components/shell/glyphs";
import { UserAvatar } from "@/components/shell/user-avatar";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { cityOf } from "@/components/shell/city";
import { useRealtime } from "@/platform/realtime/client";
import { cn } from "@/lib/utils";
import type { DirectoryEntry } from "../services/directory";
import type { PresenceView } from "../presence-adapter";
import { directoryPresenceAction } from "../actions";
import { PresenceLabel, presenceStatus, shiftLabel, useMinuteClock, workingNow } from "./time-and-presence";
import { NativeSelect } from "./form-bits";
import { PersonPane, PersonRowCard, PersonSheet, WhereLocalTime, scheduleOf, useMediaQuery, whereOf } from "./roster-bits";

/** "all" or one IANA zone that people in the directory work in. */
type ZoneFilter = string;

/** "9 on shift now in New York, 1 in Kolkata" from the people on their hours right now. */
function onShiftSentence(working: DirectoryEntry[]) {
  if (working.length === 0) return "no one on shift right now";
  const byCity = new Map<string, number>();
  for (const e of working) byCity.set(cityOf(e.timezone), (byCity.get(cityOf(e.timezone)) ?? 0) + 1);
  const parts = [...byCity.entries()].sort((a, b) => b[1] - a[1]);
  const shown = parts.slice(0, 2).map(([city, n], i) => (i === 0 ? `${n} on shift now in ${city}` : `${n} in ${city}`));
  const rest = parts.slice(2).reduce((s, [, n]) => s + n, 0);
  return shown.join(", ") + (rest ? ` and ${rest} elsewhere` : "");
}

const col = dataTableColumns<DirectoryEntry & { presenceNow: PresenceView | null; viewer: boolean }>();
type Row = DirectoryEntry & { presenceNow: PresenceView | null; viewer: boolean };

export function DirectoryView({ entries: initial, presenceWired, initialIso, viewerId }: { entries: DirectoryEntry[]; presenceWired: boolean; initialIso: string; viewerId: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const selectedId = params.get("person");
  const [team, setTeam] = useState("all");
  const [zone, setZone] = useState<ZoneFilter>("all");
  const [onlyWorking, setOnlyWorking] = useState(false);
  const [presence, setPresence] = useState<Record<string, PresenceView | null>>(() => Object.fromEntries(initial.map((e) => [e.id, e.presence])));
  const [refreshedAt, setRefreshedAt] = useState<Date | null>(null);
  const now = useMinuteClock(initialIso);
  const wide = useMediaQuery("(min-width: 1024px)");

  const refreshPresence = useCallback(async () => {
    const res = await directoryPresenceAction({ ids: initial.map((x) => x.id) });
    if (res.ok) {
      setPresence((prev) => ({ ...prev, ...Object.fromEntries(initial.map((x) => [x.id, (res.data as Record<string, PresenceView>)[x.id] ?? null])) }));
      setRefreshedAt(new Date());
    }
  }, [initial]);

  useRealtime(
    (e) => e.channel === "presence" || (e.channel === "org" && ["directory.updated", "teams.updated"].includes(e.data.type)),
    async (e) => {
      if (e.channel === "org") {
        router.refresh();
        return;
      }
      await refreshPresence();
    },
    async () => {
      if (!presenceWired) return;
      await refreshPresence();
    },
  );

  const select = useCallback((id: string | null) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("person", id);
    else url.searchParams.delete("person");
    // pushState so the browser's back closes the pane (Next syncs useSearchParams with history).
    window.history.pushState(null, "", url.toString());
  }, []);

  const teams = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of initial) for (const t of e.teams) m.set(t.id, t.name);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [initial]);

  const isWorking = useCallback((e: DirectoryEntry) => workingNow(now, e.timezone, scheduleOf(e)) === true, [now]);
  const working = useMemo(() => initial.filter(isWorking), [initial, isWorking]);

  const rows = useMemo<Row[]>(
    () =>
      initial
        .filter((e) => {
          if (team !== "all" && !e.teams.some((t) => t.id === team)) return false;
          if (zone !== "all" && e.timezone !== zone) return false;
          if (onlyWorking && !isWorking(e)) return false;
          return true;
        })
        .map((e) => ({ ...e, presenceNow: presence[e.id] ?? null, viewer: e.id === viewerId })),
    [initial, team, zone, onlyWorking, isWorking, presence, viewerId],
  );
  const selected = selectedId ? (initial.find((e) => e.id === selectedId) ?? null) : null;
  const filtersOn = team !== "all" || zone !== "all" || onlyWorking;
  const clearFilters = () => {
    setTeam("all");
    setZone("all");
    setOnlyWorking(false);
  };

  // The phone bar's node is Message for the open person (§10); without a selection it falls back to Search.
  useMobileNode(
    selected
      ? {
          label: `Message ${selected.name}`,
          icon: Mail,
          when: ["people"],
          onSelect: () => {
            window.location.href = `mailto:${selected.email}`;
          },
        }
      : null,
  );

  // Escape closes the pane from anywhere on the page (the sheet handles its own Escape).
  useEffect(() => {
    if (!wide || !selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") select(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [wide, selected, select]);

  const paneOpen = wide && Boolean(selected);
  const minuteKey = now.getMinutes();
  const columns = useMemo<DataTableColumn<Row>[]>(
    () =>
      col.columns([
        col.accessor((r) => `${r.name} ${r.designation} ${r.department} ${r.email} ${r.city ?? ""} ${r.teams.map((t) => t.name).join(" ")}`, {
          id: "name",
          header: "Person",
          sortFn: (a: { original: Row }, b: { original: Row }) => a.original.name.localeCompare(b.original.name),
          cell: (c) => {
            const r = c.row.original;
            return (
              <span className="flex min-w-0 items-center gap-3 py-1">
                <UserAvatar name={r.name} src={r.photoUrl} size="sm" presence={r.presenceNow ? <PresenceGlyph status={presenceStatus(r.presenceNow)} size={10} /> : undefined} />
                <span className="min-w-0">
                  <span className="block truncate text-body font-semibold text-ink">
                    {r.name}
                    {r.viewer && <span className="font-normal text-ink-2"> · you</span>}
                  </span>
                  <span className="block max-w-[16rem] truncate text-meta text-ink-2">{r.designation}</span>
                </span>
              </span>
            );
          },
        }),
        col.accessor((r) => r.teams.map((t) => t.name).join(", "), {
          id: "team",
          header: "Team",
          cell: (c) => {
            const r = c.row.original;
            const primary = r.teams.find((t) => t.isPrimary) ?? r.teams[0];
            if (!primary) return <span className="text-ink-2">No team yet</span>;
            return (
              <span className="block max-w-[14rem] truncate">
                {primary.name}
                {primary.isLead && <span className="text-ink-2"> · lead</span>}
                {r.teams.length > 1 && <span className="text-ink-2"> and {r.teams.length - 1} more</span>}
              </span>
            );
          },
        }),
        col.accessor((r) => r.presenceNow?.label ?? "", {
          id: "status",
          header: "Status",
          cell: (c) => <PresenceLabel presence={c.row.original.presenceNow} timeZone={c.row.original.timezone} className="max-w-[18rem]" />,
        }),
        col.accessor((r) => whereOf(r), {
          id: "where",
          header: "Local time",
          cell: (c) => {
            const r = c.row.original;
            const s = paneOpen ? null : shiftLabel(scheduleOf(r), r.timezone, now);
            return (
              <span className="block min-w-0">
                <WhereLocalTime entry={r} initialIso={initialIso} />
                {!paneOpen && <span className="tabular block truncate text-meta text-ink-2">{s ? `Shift ${s}` : "No shift set"}</span>}
              </span>
            );
          },
        }),
      ]),
    // `now` only changes on the minute; the shift column needs it for the zone abbreviation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [initialIso, minuteKey, paneOpen],
  );

  const standfirst =
    initial.length === 0
      ? "No one in the directory yet. Active employees appear here as soon as the People team adds them."
      : `Find a colleague, see if they are working and what time it is for them. ${initial.length} ${initial.length === 1 ? "person" : "people"}; ${onShiftSentence(working)}.`;

  const pane = selected && (
    <PersonPane entry={selected} presence={presence[selected.id] ?? null} initialIso={initialIso} viewerId={viewerId} onClose={wide ? () => select(null) : undefined} as={wide ? "aside" : "div"} />
  );

  return (
    <>
      <PageHeader
        title="Directory"
        standfirst={standfirst}
        tools={
          <Button variant="outline" asChild>
            <Link href="/org-chart">Org chart</Link>
          </Button>
        }
      />

      {initial.length === 0 ? (
        <EmptyState piece="node" title="No one in the directory yet." description="Active employees appear here as soon as the People team adds them." />
      ) : (
        <div className={cn("grid grid-cols-1 gap-6", wide && selected && "lg:grid-cols-[minmax(0,1fr)_26rem]")}>
          <div className="kw-settle min-w-0 space-y-3" style={{ "--i": 1 } as React.CSSProperties}>
            {/* The "On shift now" toggle as text on a rule (§11.4), with the live mark at the right. */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line pb-2">
              <div className="flex items-center gap-4" role="group" aria-label="Show">
                {(
                  [
                    { on: false, label: "Everyone", n: initial.length },
                    { on: true, label: "On shift now", n: working.length },
                  ] as const
                ).map((o) => (
                  <button
                    key={o.label}
                    type="button"
                    aria-pressed={onlyWorking === o.on}
                    onClick={() => setOnlyWorking(o.on)}
                    className={cn(
                      "relative inline-flex h-8 items-center gap-1.5 rounded-xs text-ui after:absolute after:inset-x-0 after:-bottom-2 after:h-0.5 after:bg-ink after:opacity-0 fine:hover:text-ink",
                      onlyWorking === o.on ? "text-ink after:opacity-100" : "text-ink-muted",
                    )}
                  >
                    {o.label}
                    <span className="tabular text-cell text-ink-muted">{o.n}</span>
                  </button>
                ))}
              </div>
              <p className="ml-auto flex items-center gap-1.5 text-cell text-ink-muted" aria-live="polite">
                {presenceWired ? (
                  <>
                    <span className="kw-live" aria-hidden />
                    Status is live{refreshedAt ? ` · updated ${new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(refreshedAt)}` : ""}
                  </>
                ) : (
                  <>
                    <CircleMinus aria-hidden className="size-4 shrink-0 text-ink-subtle" />
                    Status appears once presence is switched on
                  </>
                )}
              </p>
            </div>

            <DataTable
              columns={columns}
              data={rows}
              caption="People in the company, with team, status, local time and shift"
              searchable
              searchPlaceholder="Filter by name, role, team or city"
              getRowId={(r) => r.id}
              onRowClick={(r) => select(r.id)}
              selectedId={selectedId}
              flush
              stickyHeader={false}
              initialSort={[{ id: "name", desc: false }]}
              pageSize={50}
              toolbar={
                <>
                  <NativeSelect aria-label="Filter by team" value={team} onChange={(e) => setTeam(e.target.value)} className="w-auto min-w-40">
                    <option value="all">All teams</option>
                    {teams.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </NativeSelect>
                  <NativeSelect aria-label="Filter by time zone" value={zone} onChange={(e) => setZone(e.target.value as ZoneFilter)} className="w-auto min-w-36">
                    <option value="all">All time zones</option>
                    {[...new Set(initial.map((e) => e.timezone))].sort().map((tz) => (
                      <option key={tz} value={tz}>
                        {cityOf(tz)}
                      </option>
                    ))}
                  </NativeSelect>
                  {filtersOn && (
                    <Button variant="outline" size="sm" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  )}
                </>
              }
              mobileCard={(r) => <PersonRowCard entry={r} presence={r.presenceNow} initialIso={initialIso} onSelect={() => select(r.id)} selected={r.id === selectedId} />}
              empty={
                <EmptyState
                  compact
                  piece="node"
                  title="No one matches that filter."
                  description={onlyWorking ? "No one is on their shift right now. Each person’s hours are under their local time." : "Try another team or time zone."}
                  action={
                    <Button variant="outline" size="sm" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  }
                />
              }
            />
            {filtersOn && rows.length > 0 && (
              <p className="text-cell text-ink-muted" aria-live="polite">
                Showing {rows.length} of {initial.length}
              </p>
            )}
          </div>

          {wide && selected && (
            <div className="slab slab--lift kw-fade self-start p-5 lg:sticky lg:top-[calc(var(--topbar-h)+1.25rem)]" key={selected.id}>
              {pane}
            </div>
          )}
        </div>
      )}

      {!wide && (
        <PersonSheet open={Boolean(selected)} onOpenChange={(o) => !o && select(null)} title={selected?.name ?? "Person"} description={selected ? `${selected.designation} · ${selected.department}` : ""}>
          {pane}
        </PersonSheet>
      )}
    </>
  );
}
