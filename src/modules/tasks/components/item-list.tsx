"use client";

import Link from "next/link";
import { useEffect, useOptimistic, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/shell/error-state";
import { cn } from "@/lib/utils";
import { useLiveList } from "@/platform/realtime/live";
import { LIST_SHORTCUT_EVENT, useShortcutsOptional, type ListShortcutDetail } from "@/platform/shortcuts/context";
import type { ActionItemSummary } from "../service";
import { ACTION_ITEM_STATUSES, type ActionItemStatus } from "../schema-constants";
import { CircleAlert, Hand, TriangleAlert } from "lucide-react";
import { claimActionItem, setActionItemStatus } from "../actions";
import { addDaysToDate } from "@/platform/time";
import { DueText, PriorityMark, StatusWord, statusLabel } from "./item-meta";
import { DoneToggle } from "./done-toggle";

type Bucket = "overdue" | "blocked" | "today" | "week" | "upcoming" | "someday" | "done";
const BUCKET_LABEL: Record<Bucket, string> = {
  overdue: "Overdue",
  blocked: "Blocked",
  today: "Due today",
  week: "This week",
  upcoming: "Later",
  someday: "No due date",
  done: "Done",
};
const ORDER: Bucket[] = ["overdue", "blocked", "today", "week", "upcoming", "someday", "done"];

function bucketOf(i: ActionItemSummary, today: string): Bucket {
  if (i.status === "done") return "done";
  if (i.overdue) return "overdue";
  if (i.status === "blocked") return "blocked";
  if (i.dueDate === today) return "today";
  if (i.dueDate) return i.dueDate <= addDaysToDate(today, 7) ? "week" : "upcoming";
  return "someday";
}

export type ItemLayout = "list" | "board";

/**
 * The focused list (DIRECTION.md §11.6): one slab, groups on rules (Overdue first, then
 * Blocked, Due today, Upcoming, No due date, Done), 40px rows with the drawn square, the
 * title, a Cell meta line, the priority word and the due word. `J` / `K` move, `↵` opens,
 * `X` ticks the row done; the square toggles done ↔ to do with an optimistic settle and a
 * saving hairline, and an inline error row with Retry on failure. `layout="board"` lays the
 * same items out by state in four ruled columns inside the one slab.
 */
export function ItemList({
  items,
  today,
  showAssignee = true,
  emptyHint,
  selfId,
  layout = "list",
}: {
  items: ActionItemSummary[];
  today: string;
  selfId: string;
  showAssignee?: boolean;
  emptyHint?: React.ReactNode;
  layout?: ItemLayout;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState<{ id: string; message: string; retry: () => void } | null>(null);
  const [optimistic, applyOptimistic] = useOptimistic(items, (state, patch: { id: string; status: ActionItemStatus }) =>
    state.map((i) => (i.id === patch.id ? { ...i, status: patch.status, overdue: patch.status === "done" ? false : i.overdue } : i)),
  );
  const listRef = useRef<HTMLDivElement>(null);
  const shortcuts = useShortcutsOptional();
  // NOTIF-05: someone else creating, assigning or completing an item refreshes this list.
  useLiveList("tasks", { types: ["task.changed"] });

  const mark = (id: string, on: boolean) =>
    setSaving((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  function change(item: ActionItemSummary, status: ActionItemStatus, blockedReason?: string) {
    startTransition(async () => {
        setFailed(null);
        applyOptimistic({ id: item.id, status });
        mark(item.id, true);
        const res = await setActionItemStatus({ id: item.id, status, blockedReason });
        mark(item.id, false);
        if (!res.ok) {
          setFailed({ id: item.id, message: res.error.message, retry: () => change(item, status, blockedReason) });
          return;
        }
        if (status === "done") {
          toast.success(`Done · ${item.title}`, {
            action: { label: "Undo", onClick: () => change({ ...item, status: "done" }, item.status, item.blockedReason ?? undefined) },
          });
        }
      router.refresh();
    });
  }

  const claim = (item: ActionItemSummary) => {
    startTransition(async () => {
      setFailed(null);
      mark(item.id, true);
      const res = await claimActionItem({ id: item.id });
      mark(item.id, false);
      if (!res.ok) setFailed({ id: item.id, message: res.error.message, retry: () => claim(item) });
      else {
        toast.success(`It’s yours · ${item.title}`);
        router.refresh();
      }
    });
  };

  // Roving focus across rows: J / K move, ↵ opens, X ticks done (registry list actions, so
  // people can change the keys or switch single keys off). Never animated.
  const runListAction = (action: string, target: EventTarget | null): boolean => {
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
    if (rows.length === 0) return false;
    const i = rows.findIndex((r) => r === document.activeElement || r.contains(document.activeElement));
    if (action === "list.next") {
      rows[Math.min(rows.length - 1, i + 1)]?.focus();
      return true;
    }
    if (action === "list.previous") {
      rows[Math.max(0, i - 1)]?.focus();
      return true;
    }
    if (action === "list.open" && i >= 0 && target === rows[i]) {
      const id = rows[i].dataset.row;
      if (id) router.push(`/tasks/${id}`);
      return Boolean(id);
    }
    if (action === "list.toggle-done" && i >= 0) {
      const id = rows[i].dataset.row;
      const item = optimistic.find((x) => x.id === id);
      if (item?.canWork && !pending) {
        change(item, item.status === "done" ? "todo" : "done");
        return true;
      }
    }
    return false;
  };
  const latest = useRef(runListAction);
  useEffect(() => {
    latest.current = runListAction;
  });
  const hasList = optimistic.length > 0;
  useEffect(() => {
    const el = listRef.current;
    if (!el || !shortcuts) return;
    const on = (e: Event) => {
      const { id, target } = (e as CustomEvent<ListShortcutDetail>).detail;
      if (latest.current(id, target)) e.preventDefault();
    };
    el.addEventListener(LIST_SHORTCUT_EVENT, on);
    return () => el.removeEventListener(LIST_SHORTCUT_EVENT, on);
  }, [shortcuts, hasList, layout]);

  // Without the app frame's shortcut engine: the fixed keys.
  const KEYS: Record<string, string> = { j: "list.next", ArrowDown: "list.next", k: "list.previous", ArrowUp: "list.previous", Enter: "list.open", x: "list.toggle-done", X: "list.toggle-done" };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (shortcuts) return;
    const t = e.target as HTMLElement;
    if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
    const action = KEYS[e.key];
    if (action && runListAction(action, t)) e.preventDefault();
  };

  if (optimistic.length === 0) return <>{emptyHint}</>;

  const row = (item: ActionItemSummary, dense = false) => (
    <li
      key={item.id}
      data-row={item.id}
      tabIndex={0}
      className={cn(
        "relative grid items-start gap-x-3 px-4 py-2 outline-none focus-visible:bg-wash focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:px-5",
        dense ? "grid-cols-[auto_minmax(0,1fr)]" : "grid-cols-[auto_minmax(0,1fr)] md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-center",
        "min-h-11 md:min-h-10",
      )}
    >
      <DoneToggle
        status={item.status}
        title={item.title}
        canWork={item.canWork}
        pending={pending}
        onToggle={() => change(item, item.status === "done" ? "todo" : "done")}
      />
      <div className="min-w-0 py-0.5">
        <Link
          href={`/tasks/${item.id}`}
          tabIndex={-1}
          className={cn(
            "block min-w-0 text-ink outline-none fine:hover:underline fine:hover:decoration-line-strong fine:hover:underline-offset-[0.2em]",
            // Row titles one step above meta (type-scale finding): 16px on the full list, 15px when dense.
            dense ? "line-clamp-2 text-body" : "line-clamp-2 text-row font-medium md:truncate",
            item.status === "done" && "text-ink-muted line-through decoration-line-strong",
          )}
        >
          {item.title}
        </Link>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-cell text-ink-muted">
          <span className="sr-only">Status: {statusLabel(item.status)}.</span>
          {item.status === "blocked" && <StatusWord status="blocked" size="sm" />}
          {item.status === "blocked" && item.blockedReason && <span className="max-w-[48ch] truncate text-bad">{item.blockedReason}</span>}
          {item.status === "in_progress" && <StatusWord status="in_progress" size="sm" />}
          {showAssignee && <AssigneeLine item={item} selfId={selfId} />}
          <span className={cn("inline-flex items-center gap-2", !dense && "md:hidden")}>
            <PriorityMark priority={item.priority} />
            <DueText dueDate={item.dueDate} status={item.status} today={today} />
          </span>
          {item.commentCount > 0 && (
            <span className="tabular">
              {item.commentCount} {item.commentCount === 1 ? "comment" : "comments"}
            </span>
          )}
          {item.linkCount > 0 && (
            <span className="tabular">
              {item.linkCount} {item.linkCount === 1 ? "link" : "links"}
            </span>
          )}
        </p>
        {failed?.id === item.id && <ErrorState inline className="mt-1 px-0" title="Couldn’t save" description={failed.message} onRetry={failed.retry} />}
      </div>
      {!dense && (
        <div className="col-start-2 flex items-center gap-4 md:col-start-3">
          {item.canClaim && !item.assignee && (
            <Button size="sm" variant="outline" onClick={() => claim(item)} aria-disabled={pending || undefined} tabIndex={-1}>
              <Hand data-icon="inline-start" />
              Take it
            </Button>
          )}
          <span className="hidden w-20 md:inline-flex">
            <PriorityMark priority={item.priority} />
          </span>
          <DueText dueDate={item.dueDate} status={item.status} today={today} className="hidden w-32 justify-end text-right md:inline-flex" />
        </div>
      )}
      {saving.has(item.id) && <span className="kw-saving" aria-hidden />}
    </li>
  );


  if (layout === "board") {
    const cols = ACTION_ITEM_STATUSES.map((s) => ({ status: s, rows: optimistic.filter((i) => i.status === s) }));
    return (
      <div ref={listRef} data-shortcut-scope="list" onKeyDown={onKeyDown} className="space-y-3" aria-busy={pending}>
        <div className="slab overflow-hidden">
          <div className="grid grid-cols-1 md:grid-cols-2 md:divide-x md:divide-line xl:grid-cols-4">
            {cols.map((c) => (
              <section key={c.status} aria-labelledby={`col-${c.status}`} className="min-w-0 border-t border-line first:border-t-0 md:border-t-0 md:max-xl:[&:nth-child(n+3)]:border-t">
                <h3 id={`col-${c.status}`} className="flex items-center gap-2 px-4 pt-3.5 pb-2 text-colhead text-ink md:px-5">
                  <StatusWord status={c.status} />
                  <span className="tabular text-ink-muted">{c.rows.length}</span>
                </h3>
                {c.rows.length === 0 ? (
                  <p className="px-4 pb-4 text-cell text-ink-muted md:px-5">{c.status === "blocked" ? "Nothing blocked." : "Nothing here."}</p>
                ) : (
                  <ul className="ledger pb-2">{c.rows.map((item) => row(item, true))}</ul>
                )}
              </section>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const groups = new Map<Bucket, ActionItemSummary[]>();
  for (const i of optimistic) {
    const b = bucketOf(i, today);
    groups.set(b, [...(groups.get(b) ?? []), i]);
  }

  return (
    <div ref={listRef} data-shortcut-scope="list" onKeyDown={onKeyDown} className="space-y-3" aria-busy={pending}>
      <div className="slab overflow-hidden">
        {ORDER.filter((b) => groups.has(b)).map((b, gi) => {
          const rows = groups.get(b)!;
          const headingId = `bucket-${b}`;
          const bad = b === "overdue" || b === "blocked";
          return (
            <section key={b} aria-labelledby={headingId} className={cn(gi > 0 && "border-t border-line-strong")}>
              <h3 id={headingId} className={cn("flex items-center gap-2 px-4 pt-3.5 pb-1.5 text-colhead md:px-5", bad ? "text-bad" : b === "today" ? "text-warn" : "text-ink-muted")}>
                {bad && <CircleAlert aria-hidden className="size-4 shrink-0" />}
                {b === "today" && <TriangleAlert aria-hidden className="size-4 shrink-0" />}
                {BUCKET_LABEL[b]}
                <span className="tabular text-ink">{rows.length}</span>
              </h3>
              <ul className="ledger pb-1.5">{rows.map((item) => row(item))}</ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function AssigneeLine({ item, selfId }: { item: ActionItemSummary; selfId: string }) {
  if (item.isPersonal) return <span>Personal</span>;
  const assigneeIsMe = item.assignee?.id === selfId;
  const creatorIsMe = item.creator.id === selfId;
  const parts: string[] = [];
  if (item.team) parts.push(item.team.name);
  if (item.assignee && !assigneeIsMe) parts.push(item.assignee.name);
  if (item.team && item.assignee && assigneeIsMe) parts.push("taken by you");
  if (item.team && !item.assignee) parts.push("nobody has taken it yet");
  if (!creatorIsMe) parts.push(`assigned by ${item.creator.name}`);
  return <span className="min-w-0 truncate">{parts.join(" · ")}</span>;
}
