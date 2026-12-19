import { CircleAlert } from "lucide-react";
import Link from "next/link";
import type { DashboardWidget } from "@/platform/dashboard";
import { can } from "@/platform/authz/policy";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { TaskSquare } from "@/components/shell/glyphs";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { WidgetFrame } from "@/components/shell/widget-frame";
import { Meter } from "@/modules/dashboards/components/bits";
import { todayIn } from "@/platform/time";
import { isoListDay } from "@/modules/dashboards/format";
import { listMyChecklistItems, listOpenChecklists } from "./service";

/** Module "org" dashboard widgets (owner: PEOPLE). */
export const widgets: DashboardWidget[] = [
  {
    id: "org.my-checklist-tasks",
    title: "Checklist tasks for you",
    order: 140,
    size: "md",
    async render({ actor }) {
      const items = await listMyChecklistItems(actor);
      if (items.length === 0) return null;
      const today = todayIn(actor.timezone);
      return (
        <WidgetFrame title="Checklist tasks for you" description={`${items.length} from onboarding and offboarding`} more={{ href: "/profile?tab=checklists", label: "All tasks" }}>
          <Ledger>
            {items.slice(0, 5).map((i) => {
              const overdue = !!i.dueDate && i.dueDate < today;
              return (
                <LedgerRow
                  key={i.id}
                  lines={2}
                  label={
                    <span className="flex min-w-0 items-start gap-3">
                      <TaskSquare state="todo" label="To do" className="mt-[5px]" />
                      <Link href={i.employeeId === actor.employeeId || !can(actor, "people.manage") ? "/profile?tab=checklists" : `/people/${i.employeeId}?tab=checklists`} className="block min-w-0 truncate rounded-xs text-body text-ink fine:hover:underline">
                        {i.title}
                      </Link>
                    </span>
                  }
                  meta={<span className="pl-[1.625rem]">{`${i.kind === "onboarding" ? "Onboarding" : "Offboarding"} · ${i.employeeName}`}</span>}
                  state={
                    i.dueDate ? (
                      overdue ? (
                        <StatusBadge tone="danger" size="sm">
                          Overdue
                        </StatusBadge>
                      ) : (
                        <span className="tabular text-cell text-ink-muted">Due {isoListDay(i.dueDate)}</span>
                      )
                    ) : undefined
                  }
                />
              );
            })}
          </Ledger>
        </WidgetFrame>
      );
    },
  },
  {
    id: "org.people-moves",
    title: "Joining and leaving",
    order: 150,
    size: "md",
    permission: "people.manage",
    async render({ actor }) {
      const open = await listOpenChecklists(actor);
      const today = todayIn(actor.timezone);
      return (
        <WidgetFrame title="Joining and leaving" count={open.length ? `${open.length} in progress` : undefined} more={{ href: "/people/checklists", label: "Checklists" }}>
          {open.length === 0 ? (
            <EmptyState compact piece="node" title="No one is onboarding or offboarding right now." description="Each person’s checklist appears here from the day it starts until it is done." />
          ) : (
            <Ledger>
              {open.slice(0, 5).map((c) => {
                const overdue = c.items.filter((i) => !i.completedAt && i.dueDate && i.dueDate < today).length;
                return (
                  <Link key={c.id} href={`/people/${c.employeeId}?tab=checklists`} className="ledger-row ledger-row--link ledger-row--two gap-x-4">
                    <span className="flex min-w-0 items-center gap-3">
                      <UserAvatar name={c.employeeName} src={c.photoFileId ? `/api/files/${c.photoFileId}/avatar` : null} size="sm" />
                      <span className="min-w-0">
                        <span className="block truncate text-body text-ink">{c.employeeName}</span>
                        <span className="block truncate text-cell text-ink-muted">
                          {c.kind === "onboarding" ? "Starts" : "Leaves"} {isoListDay(c.anchorDate)}
                        </span>
                      </span>
                    </span>
                    <span className="flex flex-col items-end gap-1">
                      <span className="tabular text-cell text-ink">
                        {c.done} <span className="text-ink-muted">of {c.total} done</span>
                      </span>
                      {overdue > 0 ? (
                        <span className="inline-flex items-center gap-1.5 text-cell text-bad">
                          <CircleAlert aria-hidden className="size-4 shrink-0" />
                          {overdue} overdue
                        </span>
                      ) : (
                        <Meter value={c.done} max={c.total} className="w-24" />
                      )}
                    </span>
                  </Link>
                );
              })}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },
];
