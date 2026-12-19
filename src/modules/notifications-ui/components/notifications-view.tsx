"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState } from "@/components/shell/empty-state";
import { ErrorState } from "@/components/shell/error-state";
import { PageHeader } from "@/components/shell/page-header";
import { DateTimeText } from "@/components/shell/date-time-text";
import { UserAvatar } from "@/components/shell/user-avatar";
import { Bell, BellPlus, CheckCheck } from "lucide-react";
import { toast } from "sonner";
import { useLiveList } from "@/platform/realtime/live";
import { NOTIFICATION_CATEGORIES } from "@/platform/notifications/definitions";
import { syncTabParam, useAction } from "@/modules/org/components/form-bits";
import { DeviceNotifications } from "./device-notifications";
import { PersonalSettingsNav } from "@/modules/settings/components/personal-settings-nav";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/http/result";
import {
  archiveAllReadAction,
  listNotificationsAction,
  markCategoryReadAction,
  setCategoryPreferenceAction,
  setNotificationsArchivedAction,
  setNotificationsReadAction,
  setQuietHoursAction,
} from "../actions";

type Page = Extract<Awaited<ReturnType<typeof listNotificationsAction>>, { ok: true }>["data"];
type Item = Page["items"][number];
type Filter = "all" | "unread" | "archived";
/** "Remind me" (P14): the page wires My space's own reminder action in; this module never imports My space (ME-01). */
export type RemindAction = (input: { title: string; date: string; time: string }) => Promise<ActionResult<unknown>>;

/** Tomorrow's date in the person's zone, for "Remind me tomorrow at 9:00 AM". */
function tomorrowIn(timeZone: string): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Filter chip (DIRECTION-V3 §9): pressed = action tint; the count is part of the name. */
function Chip({ active, onClick, children, count, countLabel }: { active: boolean; onClick: () => void; children: ReactNode; count?: number; countLabel?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "kw-press inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-ui font-medium transition-colors duration-(--dur-hover) ease-out coarse:h-11",
        active ? "border-transparent bg-action-tint text-action-tint-ink" : "border-line-strong bg-surface text-ink-2 fine:hover:bg-raised fine:hover:text-ink",
      )}
    >
      {children}
      {count !== undefined && count > 0 && (
        <span className={cn("tabular text-meta font-semibold", active ? "text-action-tint-ink" : "text-ink-2")}>
          {count}
          {countLabel && <span className="sr-only"> {countLabel}</span>}
        </span>
      )}
    </button>
  );
}

function InboxLoading() {
  return (
    <div className="ledger" aria-busy="true" aria-label="Loading notifications">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="flex min-h-13 items-center gap-3">
          <span className="size-[1.625rem] shrink-0 rounded-full bg-line" />
          <span className="flex-1 space-y-2">
            <span className="kw-bar" style={{ width: `${48 + ((i * 17) % 30)}%` }} />
            <span className="kw-bar w-1/4" />
          </span>
        </div>
      ))}
    </div>
  );
}

function Inbox({ employeeId, timeZone, onCounts, remind }: { employeeId: string; timeZone: string; onCounts: (c: Page["counts"] | null, newest: Item | null) => void; remind?: RemindAction }) {
  const router = useRouter();
  const [filter, setFilterState] = useState<Filter>("all");
  const [category, setCategoryState] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { run, pending } = useAction();
  const qc = useQueryClient();
  const setFilter = (f: Filter) => {
    setFilterState(f);
    setSelected(new Set());
  };
  const setCategory = (c: string | null) => {
    setCategoryState(c);
    setSelected(new Set());
  };

  const query = useInfiniteQuery({
    queryKey: ["notifications", "inbox", filter, category],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }): Promise<Page> => {
      const r = await listNotificationsAction({ filter, category, cursor: pageParam });
      if (!r.ok) throw new Error(r.error.message);
      return r.data;
    },
    getNextPageParam: (last) => last.nextCursor,
  });
  const items: Item[] | null = query.data ? query.data.pages.flatMap((p) => p.items) : null;
  const counts = query.data?.pages[0]?.counts ?? null;
  const cursor = query.hasNextPage;
  const error = query.isError ? query.error.message : null;
  const loadingMore = query.isFetchingNextPage;
  const load = async () => {
    await qc.invalidateQueries({ queryKey: ["notifications", "inbox"] });
  };
  const more = () => void query.fetchNextPage();

  // The masthead's standfirst reads from the first page: counts and the newest item.
  const reported = query.data?.pages[0];
  useEffect(() => {
    if (filter === "all" && category === null) onCounts(reported?.counts ?? null, reported?.items[0] ?? null);
  }, [reported, filter, category, onCounts]);

  // Live: new notifications or reads in another tab/the bell refresh the list (PLAT-01, NOTIF-01).
  useLiveList(`employee:${employeeId}`, { types: ["notification.created", "notification.read"], queryKeys: [["notifications", "inbox"]], debounceMs: 150 });

  const ids = [...selected];
  const act = async <T,>(fn: () => Promise<ActionResult<T>>, msg?: string) => {
    const ok = await run(fn, { success: msg ?? null, refresh: false });
    if (ok) {
      setSelected(new Set());
      await load();
      void qc.invalidateQueries({ queryKey: ["shell", "bell"] });
    }
  };

  // "Mark done" can be undone (audit implication: undo after every decision): one toast, one tap back.
  const markDone = async (targets: string[]) => {
    const r = await setNotificationsArchivedAction({ ids: targets, archived: true });
    if (!r.ok) {
      toast.error(r.error.message);
      return;
    }
    setSelected(new Set());
    await load();
    void qc.invalidateQueries({ queryKey: ["shell", "bell"] });
    toast.success(targets.length === 1 ? "Marked as done" : `${targets.length} marked as done`, {
      action: {
        label: "Undo",
        onClick: () =>
          void setNotificationsArchivedAction({ ids: targets, archived: false }).then(async (u) => {
            if (!u.ok) return void toast.error(u.error.message);
            await load();
            void qc.invalidateQueries({ queryKey: ["shell", "bell"] });
          }),
      },
    });
  };

  const remindMe = async (n: Item) => {
    if (!remind) return;
    const r = await remind({ title: n.title.slice(0, 200), date: tomorrowIn(timeZone), time: "09:00" });
    if (!r.ok) return void toast.error(r.error.message);
    toast.success("We’ll remind you tomorrow at 9:00 AM", { description: "It’s in My space, under Reminders." });
  };

  const open = async (n: Item) => {
    if (!n.readAt) await setNotificationsReadAction({ ids: [n.id], read: true });
    if (n.href) router.push(n.href);
    else void load();
  };

  // Only the categories this person actually receives (P4): a staff member never sees Finance or
  // Projects and specs chips they cannot use. The chosen one stays, so a filter never vanishes under you.
  const categories = Object.entries(NOTIFICATION_CATEGORIES).filter(([key]) => key === category || (counts ? key in counts.byCategory : false));
  const label = (n: Item) => NOTIFICATION_CATEGORIES[n.category as keyof typeof NOTIFICATION_CATEGORIES]?.label ?? n.category;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div className="flex items-center gap-1.5" role="group" aria-label="Show">
          {(["all", "unread", "archived"] as const).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                "kw-press inline-flex h-9 items-center gap-1.5 rounded-[var(--r-control)] px-3 text-ui font-semibold coarse:h-11",
                filter === f ? "bg-raised text-ink ring-1 ring-line-strong ring-inset" : "text-ink-2 fine:hover:bg-raised fine:hover:text-ink",
              )}
            >
              {f === "all" ? "All" : f === "unread" ? "Unread" : "Done"}
              {counts && <span className="tabular text-meta font-normal text-ink-2">{f === "all" ? counts.all : f === "unread" ? counts.unread : counts.archived}</span>}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          {selected.size > 0 ? (
            <>
              <span className="tabular mr-2 text-meta text-ink-2" aria-live="polite">
                {selected.size} selected
              </span>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => setNotificationsReadAction({ ids, read: true }))}>
                Mark read
              </Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => setNotificationsReadAction({ ids, read: false }))}>
                Mark unread
              </Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => (filter === "archived" ? act(() => setNotificationsArchivedAction({ ids, archived: false }), "Back in your Inbox") : void markDone(ids))}>
                {filter === "archived" ? "Move back to Inbox" : "Mark done"}
              </Button>
            </>
          ) : (
            filter !== "archived" && (
              <>
                <Button size="sm" variant="outline" disabled={pending || !counts?.unread} onClick={() => act(() => markCategoryReadAction({ category }), "All marked as read")}>
                  Mark all as read
                </Button>
                <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => archiveAllReadAction({}), "Read updates moved to Done")}>
                  Move read to Done
                </Button>
              </>
            )
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Category">
        <Chip active={category === null} onClick={() => setCategory(null)}>
          Everything
        </Chip>
        {categories.map(([key, c]) => (
          <Chip key={key} active={category === key} onClick={() => setCategory(key)} count={counts?.byCategory[key] ?? 0} countLabel="unread">
            {c.label}
          </Chip>
        ))}
      </div>

      {error ? (
        <ErrorState title="Couldn’t load your updates" description={`${error} The bell in the top bar still works.`} onRetry={load} />
      ) : items === null ? (
        <InboxLoading />
      ) : items.length === 0 ? (
        <EmptyState
          icon={filter === "unread" ? CheckCheck : Bell}
          hue={filter === "unread" ? "green" : "blue"}
          title={filter === "unread" ? "You’re all caught up." : filter === "archived" ? "Nothing marked as done yet." : "Nothing here yet."}
          description={filter === "archived" ? "Updates you mark as done are kept here, so you can find them again." : "Requests, tasks given to you, mentions and salary updates arrive here and in the bell."}
        />
      ) : (
        <>
          <ul className="kw-card flex flex-col gap-px p-1.5" aria-label="Updates">
            {items.map((n) => {
              const checked = selected.has(n.id);
              const unread = !n.readAt && filter !== "archived";
              return (
                <li key={n.id} className={cn("flex min-h-16 items-start gap-3 rounded-[var(--r-tile)] px-3 py-3", checked && "bg-raised ring-1 ring-line-strong ring-inset")}>
                  <Checkbox
                    className="relative mt-2 before:absolute before:-inset-3 before:content-['']"
                    checked={checked}
                    onCheckedChange={(c) =>
                      setSelected((prev) => {
                        const s = new Set(prev);
                        if (c) s.add(n.id);
                        else s.delete(n.id);
                        return s;
                      })
                    }
                    aria-label={`Select “${n.title}”`}
                  />
                  {n.actorName ? (
                    <UserAvatar name={n.actorName} src={n.actorPhotoUrl} size="sm" />
                  ) : (
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-a-blue-tile text-a-blue">
                      <Bell aria-hidden className="size-4" />
                    </span>
                  )}
                  <button type="button" onClick={() => open(n)} className="min-w-0 flex-1 rounded-[6px] text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className={cn("flex min-w-0 items-center gap-2 text-row text-ink", unread ? "font-semibold" : "font-medium")}>
                        {unread && <span className="size-2 shrink-0 rounded-full bg-info-solid" role="img" aria-label="Unread" />}
                        <span className="truncate">{n.title}</span>
                      </span>
                      <span className="tabular shrink-0 text-meta text-ink-2">
                        <DateTimeText value={n.createdAt} timeZone={timeZone} format="relative" />
                      </span>
                    </span>
                    {n.body && <span className="mt-0.5 line-clamp-2 block text-body text-ink-2">{n.body}</span>}
                    <span className="mt-0.5 block truncate text-meta text-ink-2">
                      {label(n)}
                      {n.actorName ? ` · ${n.actorName}` : ""}
                    </span>
                  </button>
                  <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
                    {n.href && (
                      <Button variant="link" size="sm" className="coarse:h-11" onClick={() => open(n)}>
                        Open
                      </Button>
                    )}
                    {remind && filter !== "archived" && (
                      <Button variant="ghost" size="sm" className="text-ink-2 coarse:h-11" aria-label={`Remind me about “${n.title}” tomorrow at 9:00 AM`} title="Remind me tomorrow at 9:00 AM" onClick={() => void remindMe(n)}>
                        <BellPlus data-icon="inline-start" aria-hidden />
                        <span className="hidden sm:inline">Remind me</span>
                      </Button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center justify-between pt-1 text-meta text-ink-2">
            <span className="tabular">{items.length} shown</span>
            {cursor && (
              <Button variant="outline" size="sm" onClick={more} disabled={loadingMore}>
                {loadingMore && <Spinner data-icon="inline-start" />}
                Show older
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export interface PreferenceRow {
  category: string;
  label: string;
  description: string;
  inApp: boolean;
  email: boolean;
  locked: boolean;
}

/** "21:00" → "9:00 PM" for the quiet-hours sentence. */
function wall(hhmm: string) {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function Preferences({ categories, quietHours }: { categories: PreferenceRow[]; quietHours: { start: string | null; end: string | null; timezone: string } }) {
  const [rows, setRows] = useState(categories);
  const { run, pending } = useAction();
  const [quietOn, setQuietOn] = useState(Boolean(quietHours.start));
  const [start, setStart] = useState(quietHours.start ?? "21:00");
  const [end, setEnd] = useState(quietHours.end ?? "08:00");
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const toggle = async (category: string, channel: "inApp" | "email", enabled: boolean) => {
    setRows((prev) => prev.map((r) => (r.category === category ? { ...r, [channel]: enabled } : r)));
    const ok = await run(() => setCategoryPreferenceAction({ category, channel, enabled }), { refresh: false });
    if (!ok) setRows((prev) => prev.map((r) => (r.category === category ? { ...r, [channel]: !enabled } : r)));
  };

  return (
    <div className="kw-card max-w-[44rem] p-5 md:p-6">
      <section aria-labelledby="pref-cats">
        <h2 id="pref-cats" className="text-section text-ink">
          What reaches you
        </h2>
        <p className="mt-1 max-w-[56ch] text-body text-ink-2">Email goes only for things you need to act on. Account and security notices can’t be turned off.</p>
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)_4rem_4rem] items-center gap-x-3 border-b border-line-strong pb-1.5 text-meta font-semibold text-ink-2" aria-hidden>
          <span>What</span>
          <span className="text-center">In app</span>
          <span className="text-center">Email</span>
        </div>
        <ul className="ledger">
          {rows.map((r) => (
            <li key={r.category} className="grid min-h-13 grid-cols-[minmax(0,1fr)_4rem_4rem] items-center gap-x-3 py-2">
              <span className="min-w-0">
                <span className="block text-ui font-semibold text-ink">{r.label}</span>
                <span className="block text-meta text-ink-2">
                  {r.description}
                  {r.locked ? " Always on, so you never miss it." : ""}
                </span>
              </span>
              <span className="flex justify-center">
                <Switch checked={r.inApp} disabled={r.locked || pending} onCheckedChange={(c) => toggle(r.category, "inApp", c)} aria-label={`${r.label} in the app`} />
              </span>
              <span className="flex justify-center">
                <Switch checked={r.email} disabled={r.locked || pending} onCheckedChange={(c) => toggle(r.category, "email", c)} aria-label={`${r.label} by email`} />
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="pref-quiet" className="mt-6 border-t border-line pt-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="pref-quiet" className="text-row text-ink">
              Quiet hours
            </h2>
            <p className="mt-1 max-w-[56ch] text-body text-ink-2">Emails wait until your quiet hours end ({quietHours.timezone.replace(/_/g, " ")} time). Updates in the app still arrive.</p>
          </div>
          <Switch checked={quietOn} onCheckedChange={setQuietOn} aria-label="Use quiet hours" />
        </div>
        {quietOn && (
          <div className="mt-4 grid max-w-xs grid-cols-2 gap-3">
            <label className="grid gap-1.5 text-ui text-ink">
              From
              <Input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
            <label className="grid gap-1.5 text-ui text-ink">
              Until
              <Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
            </label>
          </div>
        )}
        <div className="mt-4 flex items-center justify-between gap-3">
          <span className="text-meta text-ink-2" aria-live="polite">
            {savedAt ? `Saved at ${savedAt}` : quietOn ? `Quiet from ${wall(start)} to ${wall(end)}` : "Quiet hours are off"}
          </span>
          <Button
            variant="outline"
            disabled={pending}
            onClick={async () => {
              const ok = await run(() => setQuietHoursAction(quietOn ? { start, end } : { start: null, end: null }), { success: quietOn ? "Quiet hours saved" : "Quiet hours off", refresh: false });
              if (ok) setSavedAt(new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date()));
            }}
          >
            Save quiet hours
          </Button>
        </div>
      </section>
      <DeviceNotifications timeZone={quietHours.timezone} />
    </div>
  );
}

export function NotificationsView({
  employeeId,
  timeZone,
  initialTab,
  categories,
  quietHours,
  remind,
}: {
  employeeId: string;
  timeZone: string;
  initialTab: string;
  remind?: RemindAction;
  categories: PreferenceRow[];
  quietHours: { start: string | null; end: string | null; timezone: string };
}) {
  const [head, setHead] = useState<{ counts: Page["counts"] | null; newest: Item | null }>({ counts: null, newest: null });
  const onCounts = useCallback((counts: Page["counts"] | null, newest: Item | null) => setHead({ counts, newest }), []);
  const standfirst = head.counts
    ? head.counts.unread === 0
      ? "You’ve read everything. Requests that need your decision are in Approvals."
      : `${head.counts.unread === 1 ? "1 update" : `${head.counts.unread} updates`} you haven’t read${head.newest ? `. The newest: “${head.newest.title}”` : ""}.`
    : "Updates for you, newest first, and how they reach you.";
  return (
    <>
      <PageHeader title="Inbox" standfirst={standfirst} />
      <Tabs defaultValue={initialTab === "preferences" ? "preferences" : "inbox"} onValueChange={syncTabParam} className="kw-settle gap-5" style={{ "--i": 1 } as React.CSSProperties}>
        <TabsList variant="line" className="h-auto w-max p-0">
          <TabsTrigger value="inbox" className="coarse:min-h-11">
            Updates
          </TabsTrigger>
          <TabsTrigger value="preferences" className="coarse:min-h-11">
            Notification settings
          </TabsTrigger>
        </TabsList>
        <TabsContent value="inbox">
          <Inbox employeeId={employeeId} timeZone={timeZone} onCounts={onCounts} remind={remind} />
        </TabsContent>
        <TabsContent value="preferences">
          <PersonalSettingsNav current="notifications" className="mb-5" />
          <Preferences categories={categories} quietHours={quietHours} />
        </TabsContent>
      </Tabs>
    </>
  );
}
