import Link from "next/link";
import { Plus } from "lucide-react";
import type { DashboardWidget } from "@/platform/dashboard";
import { todayIn } from "@/platform/time";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger } from "@/components/shell/ledger";
import { WidgetFrame } from "@/components/shell/widget-frame";
import { cn } from "@/lib/utils";
import { myItemsDigest, teamItemsDigest, type ActionItemSummary } from "./service";
import { DueText, PriorityMark, StatusWord } from "./components/item-meta";

/** Task rows (DIRECTION-V2 §2.4): title · who · coloured state, priority and due badges; the row is the link. */
function Rows({ items, today, showAssignee }: { items: ActionItemSummary[]; today: string; showAssignee?: boolean }) {
  return (
    <Ledger>
      {items.map((i) => {
        const who = showAssignee ? (i.assignee?.name ?? (i.team ? `${i.team.name} · not taken yet` : null)) : i.isPersonal ? "Personal" : i.team?.name;
        return (
          <Link key={i.id} href={`/tasks/${i.id}`} className="ledger-row ledger-row--link ledger-row--two gap-x-4">
            <span className="min-w-0">
              <span className={cn("block line-clamp-2 text-body text-ink", i.priority === "urgent" && "font-medium")}>{i.title}</span>
              <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-cell text-ink-muted">
                {i.status !== "todo" && <StatusWord status={i.status} size="sm" />}
                {(i.priority === "urgent" || i.priority === "high") && <PriorityMark priority={i.priority} />}
                {who && <span className="truncate">{who}</span>}
                {i.status === "blocked" && i.blockedReason && <span className="truncate text-bad">{i.blockedReason}</span>}
              </span>
            </span>
            {i.status !== "done" && <DueText dueDate={i.dueDate} status={i.status} today={today} className="shrink-0" />}
          </Link>
        );
      })}
    </Ledger>
  );
}

/** Module "tasks" dashboard widgets (async server components). Owner: WORK. */
export const widgets: DashboardWidget[] = [
  {
    id: "tasks.mine",
    title: "Today’s work",
    order: 110,
    size: "lg",
    permission: "tasks.self",
    async render({ actor }) {
      const d = await myItemsDigest(actor, 6);
      const today = todayIn(actor.timezone);
      const facts = [d.overdue ? `${d.overdue} overdue` : null, d.dueToday ? `${d.dueToday} due today` : null, d.blocked ? `${d.blocked} blocked` : null].filter(Boolean);
      return (
        <WidgetFrame title="Today’s work" description={d.open ? `${d.open} open${facts.length ? ` · ${facts.join(" · ")}` : ""}` : undefined} more={{ href: "/tasks", label: d.open > 6 ? `All items, ${d.open}` : "All items" }}>
          {d.top.length === 0 ? (
            <EmptyState
              compact
              piece="stem"
              title="No tasks due today."
              description="Items assigned to you appear here as they’re created, overdue first."
              action={
                <Button asChild variant="outline" size="sm">
                  <Link href="/tasks?new=1">
                    <Plus data-icon="inline-start" />
                    Add an item
                  </Link>
                </Button>
              }
            />
          ) : (
            <Rows items={d.top} today={today} />
          )}
        </WidgetFrame>
      );
    },
  },
  {
    id: "tasks.team",
    title: "Team items needing a hand",
    order: 140,
    size: "md",
    permission: "tasks.assign",
    roles: ["team_lead", "manager", "admin", "super_admin"],
    async render({ actor }) {
      const d = await teamItemsDigest(actor, 5);
      const today = todayIn(actor.timezone);
      return (
        <WidgetFrame title="Team items needing a hand" description={`${d.overdue} overdue · ${d.blocked} blocked · ${d.open} open`} more={{ href: "/tasks?view=team", label: "Team view" }}>
          {d.overdueItems.length === 0 ? (
            <EmptyState compact piece="node" title="Nothing overdue or blocked." description="Assigned items that slip past their due date or get blocked appear here." />
          ) : (
            <Rows items={d.overdueItems} today={today} showAssignee />
          )}
        </WidgetFrame>
      );
    },
  },
];
