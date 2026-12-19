import { Suspense } from "react";
import { TasksLoadingView } from "./loading-view";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { requirePagePermission } from "@/platform/authz";
import { todayIn } from "@/platform/time";
import { assignableTargets, countViews, listItems, myTeams, type ActionItemSummary } from "@/modules/tasks/service";
import { ACTION_ITEM_PRIORITIES, ACTION_ITEM_STATUSES, type ActionItemPriority, type ActionItemStatus } from "@/modules/tasks/schema-constants";
import { DUE_FILTERS, VIEWS, type DueFilter, type ItemView } from "@/modules/tasks/validation";
import { FiltersBar, type ViewTab } from "@/modules/tasks/components/filters-bar";
import { ItemList, type ItemLayout } from "@/modules/tasks/components/item-list";
import { NewItemButton, NewItemSheet, QuickAdd } from "@/modules/tasks/components/item-form";

export const metadata = { title: "My work" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const UUID = /^[0-9a-f-]{36}$/i;

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
const word = (n: number, lower = false) => {
  const w = WORDS[n] ?? String(n);
  return lower ? w.toLowerCase() : w;
};

/** The standfirst (DIRECTION.md §5.1): what is true now, figures first, the one thing that needs a hand last. */
function standfirst(view: ItemView, counts: { open: number; overdue: number }, items: ActionItemSummary[], today: string, filtered: boolean) {
  if (filtered) return `${items.length === 0 ? "Nothing" : items.length === 1 ? "One task" : `${items.length} tasks`} of ${counts.open} open ${counts.open === 1 ? "matches" : "match"} these filters.`;
  const who = view === "mine" ? "" : view === "assigned" ? " that you assigned" : " across your team";
  if (counts.open === 0) return view === "mine" ? "Nothing on your list. Tasks from your team appear here as they are created." : `Nothing open${who}.`;
  const dueToday = items.filter((i) => i.status !== "done" && i.dueDate === today).length;
  const blocked = items.filter((i) => i.status === "blocked");
  const first = `${word(counts.open)} open${who}${counts.overdue ? `, ${word(counts.overdue, true)} overdue` : ", none overdue"}.`;
  const due = dueToday ? `${word(dueToday)} ${dueToday === 1 ? "is" : "are"} due today` : "Nothing is due today";
  const reason = blocked.length === 1 && blocked[0].blockedReason ? ` on “${blocked[0].blockedReason.slice(0, 60)}${blocked[0].blockedReason.length > 60 ? "…" : ""}”` : "";
  const block = blocked.length ? `, and ${word(blocked.length, true)} ${blocked.length === 1 ? "is" : "are"} blocked${reason}.` : ".";
  return `${first} ${due}${block}`;
}

export default async function TasksPage({ searchParams }: { searchParams: Promise<SP> }) {
  // Access is decided here, before anything streams; the list itself loads behind the designed skeleton.
  const actor = await requirePagePermission("tasks.self");
  const sp = await searchParams;
  return (
    <Suspense fallback={<TasksLoadingView />}>
      <TasksBody actor={actor} sp={sp} />
    </Suspense>
  );
}

async function TasksBody({ actor, sp }: { actor: Awaited<ReturnType<typeof requirePagePermission>>; sp: SP }) {
  const view = (VIEWS as readonly string[]).includes(one(sp.view) ?? "") ? (one(sp.view) as ItemView) : "mine";
  const status = (one(sp.status)?.split(",") ?? []).filter((s): s is ActionItemStatus => (ACTION_ITEM_STATUSES as readonly string[]).includes(s));
  const priorityRaw = one(sp.priority);
  const priority = priorityRaw && (ACTION_ITEM_PRIORITIES as readonly string[]).includes(priorityRaw) ? [priorityRaw as ActionItemPriority] : undefined;
  const dueRaw = one(sp.due) ?? "any";
  const due = (DUE_FILTERS as readonly string[]).includes(dueRaw) ? (dueRaw as DueFilter) : "any";
  const assigneeId = UUID.test(one(sp.assignee) ?? "") ? one(sp.assignee) : undefined;
  const teamId = UUID.test(one(sp.team) ?? "") ? one(sp.team) : undefined;
  const q = one(sp.q)?.slice(0, 120);
  const layout: ItemLayout = one(sp.layout) === "board" ? "board" : "list";

  const today = todayIn(actor.timezone);
  const [items, counts, targets, teams] = await Promise.all([
    listItems(actor, { view, status, priority, due, assigneeId, teamId, q }),
    countViews(actor),
    assignableTargets(actor),
    myTeams(actor),
  ]);

  const tabs: ViewTab[] = [
    { view: "mine", label: "Mine", ...counts.mine },
    ...(targets.canAssign || counts.assigned.open > 0 ? [{ view: "assigned" as const, label: "Assigned by me", ...counts.assigned }] : []),
    { view: "team", label: "Team", ...counts.team },
  ];
  const filtered = status.length > 0 || !!priority || due !== "any" || !!assigneeId || !!teamId || !!q;

  const empty = filtered ? (
    <EmptyState piece="stem" title="No tasks match these filters." description="Clear the filters or pick another due date. Done tasks show only when you pick Done." />
  ) : view === "mine" ? (
    <EmptyState
      piece="stem"
      title="Nothing on your list."
      description="New tasks from your team, and the personal to-dos you add, appear here with the overdue ones on top."
      action={<NewItemButton label="New task" node={false} />}
    />
  ) : view === "assigned" ? (
    <EmptyState piece="stem" title="Tasks you assign will appear here." description="When you give a task to a person or a team, it stays here until it is done." />
  ) : (
    <EmptyState
      piece="node"
      title="Your team’s tasks will appear here."
      description={targets.canAssign ? "Tasks for your teams and the people you lead appear here." : "Tasks for a team you belong to appear here. Take one to make it yours."}
    />
  );

  return (
    <>
      <PageHeader
        title="My work"
        standfirst={standfirst(view, counts[view], items, today, filtered)}
        tools={
          <Suspense>
            <span className="hidden md:inline-flex">
              <NewItemButton />
            </span>
          </Suspense>
        }
      />
      <div className="space-y-5">
        <div data-tour="tasks.views" className="min-w-0">
          <Suspense>
            <FiltersBar tabs={tabs} view={view} layout={layout} people={targets.employees.map((e) => ({ id: e.id, name: e.name }))} teams={teams} />
          </Suspense>
        </div>
        {view === "mine" && !filtered && layout === "list" && (
          <div className="kw-settle" style={{ "--i": 1 } as React.CSSProperties}>
            <QuickAdd />
          </div>
        )}
        <div className="kw-settle" style={{ "--i": 2 } as React.CSSProperties}>
          <ItemList items={items} today={today} selfId={actor.employeeId} emptyHint={empty} layout={layout} />
        </div>
        {items.length >= 200 && <p className="text-cell text-ink-muted">Showing the first 200 items. Narrow the filters to see the rest.</p>}
      </div>
      <Suspense>
        <NewItemSheet options={{ canAssign: targets.canAssign, employees: targets.employees, teams: targets.teams }} selfId={actor.employeeId} today={today} />
      </Suspense>
    </>
  );
}
