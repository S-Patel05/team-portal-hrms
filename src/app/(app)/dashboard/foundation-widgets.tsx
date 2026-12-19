import Link from "next/link";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { can } from "@/platform/authz/policy";
import { listInbox } from "@/platform/notifications";
import type { DashboardWidget } from "@/platform/dashboard";
import { employees, teamMemberships, teams } from "@/modules/org/schema";
import { getPresenceMapAll } from "@/modules/presence/service";
import { STATUS_META } from "@/modules/presence/statuses";
import { DateTimeText } from "@/components/shell/date-time-text";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger } from "@/components/shell/ledger";
import { PresencePill } from "@/modules/presence/components/presence-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { WidgetFrame } from "@/components/shell/widget-frame";
import { cityOf } from "@/components/shell/city";
import { cn } from "@/lib/utils";

const localTime = (d: Date, tz: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz }).format(d);

/**
 * Foundation's baseline widgets (order < 100). Modules add theirs via widgets.tsx (order ≥ 100).
 * "Needs attention" is the page's own ledger now (DIRECTION.md §13 addendum), so there is no
 * attention widget here any more.
 */
export const foundationWidgets: DashboardWidget[] = [
  {
    id: "foundation.notifications",
    title: "Latest updates",
    order: 20,
    size: "md",
    async render({ actor }) {
      const items = await listInbox(actor, { limit: 5 });
      return (
        <WidgetFrame title="Latest updates" more={{ href: "/inbox", label: "Open Inbox" }}>
          {items.length === 0 ? (
            <EmptyState compact piece="stem" title="No updates yet." description="Approvals, assignments and salary news appear here as they happen." />
          ) : (
            <Ledger>
              {items.map(
                (
                  n, // Unread = a blue dot and weight 600; read rows keep no dot (DIRECTION-V3 §9 Inbox row).
                ) => (
                  <div key={n.id} className={cn("ledger-row", n.body && "ledger-row--two")}>
                    <span className="flex min-w-0 items-start gap-3">
                      <span aria-hidden className={cn("mt-[8px] size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-info-solid")} />
                      <span className="min-w-0">
                        {n.href ? (
                          <Link href={n.href} className={cn("block truncate rounded-xs text-body fine:hover:underline", n.readAt ? "text-ink" : "font-medium text-ink")}>
                            {n.readAt ? null : <span className="sr-only">Unread: </span>}
                            {n.title}
                          </Link>
                        ) : (
                          <span className={cn("block truncate text-body", n.readAt ? "text-ink" : "font-medium text-ink")}>{n.title}</span>
                        )}
                        {n.body && <span className="block truncate text-cell text-ink-muted">{n.body}</span>}
                      </span>
                    </span>
                    <DateTimeText value={n.createdAt} timeZone={actor.timezone} format="relative" className="shrink-0 text-cell text-ink-muted" />
                  </div>
                ),
              )}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },
  {
    id: "foundation.teams",
    title: "Working now",
    order: 30,
    size: "md",
    async render({ actor }) {
      const myTeams = actor.teamIds.length ? await db.select({ id: teams.id, name: teams.name }).from(teams).where(inArray(teams.id, [...actor.teamIds])) : [];
      const mates = myTeams.length
        ? await db
            .selectDistinctOn([employees.id], {
              id: employees.id,
              name: employees.displayName,
              designation: employees.designation,
              timezone: employees.timezone,
              photo: employees.photoFileId,
            })
            .from(teamMemberships)
            .innerJoin(employees, eq(employees.id, teamMemberships.employeeId))
            .where(
              and(
                inArray(teamMemberships.teamId, myTeams.map((t) => t.id)),
                isNull(teamMemberships.leftAt),
                ne(employees.id, actor.employeeId),
                eq(employees.status, "active"),
              ),
            )
            .limit(8)
        : [];
      const now = new Date();
      let presence: Awaited<ReturnType<typeof getPresenceMapAll>> = new Map();
      if (mates.length) {
        try {
          presence = await getPresenceMapAll(actor, mates.map((m) => m.id));
        } catch {
          // Presence is a courtesy here: the list still reads without it.
        }
      }
      const rank = (id: string) => {
        const s = presence.get(id)?.status;
        return s === "available" ? 0 : s === "focus" || s === "in_meeting" ? 1 : s === "on_break" || s === "lunch" || s === "prayer" || s === "away" ? 2 : 3;
      };
      const sorted = [...mates].sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
      const onFloor = mates.filter((m) => rank(m.id) < 3).length;
      return (
        <WidgetFrame title="Working now" description={mates.length ? `${onFloor} of ${mates.length} working · ${myTeams.map((t) => t.name).join(" · ")}` : undefined} more={can(actor, "attendance.team.read") ? { href: "/team/now", label: "Everyone" } : undefined}>
          {mates.length === 0 ? (
            <EmptyState compact piece="node" title="You’re not on a team yet." description="An admin adds people to teams from the Teams page; your teammates and their local times show up here." />
          ) : (
            <Ledger>
              {sorted.map((m) => {
                const p = presence.get(m.id);
                const meta = p ? STATUS_META[p.status] : null;
                return (
                  <div key={m.id} className="ledger-row ledger-row--two grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto]">
                    <span className="flex min-w-0 items-center gap-3">
                      <UserAvatar name={m.name} src={m.photo ? `/api/files/${m.photo}/avatar` : null} size="sm" />
                      <span className="min-w-0">
                        <span className="block truncate text-body text-ink">{m.name}</span>
                        <span className="block truncate text-cell text-ink-muted">{m.designation}</span>
                      </span>
                    </span>
                    <span className="hidden min-w-0 items-center gap-2 text-cell sm:flex">
                      {meta ? (
                        <>
                          <PresencePill status={p!.status} short size="sm" />
                          {p!.message && <span className="truncate text-ink-muted">{p!.message}</span>}
                        </>
                      ) : (
                        <span className="text-ink-muted">No status</span>
                      )}
                    </span>
                    <span className="tabular text-right text-cell text-ink-muted">
                      {m.timezone !== actor.timezone ? `${localTime(now, m.timezone)} in ${cityOf(m.timezone)}` : null}
                      {meta && (
                        <span className="mt-1 flex justify-end sm:hidden">
                          <PresencePill status={p!.status} short size="sm" />
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },
];
