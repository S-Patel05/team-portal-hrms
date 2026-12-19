"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { CalendarClock, CheckCheck, Eye, Inbox, MousePointerClick, Send, UserRoundCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { EmptyState } from "@/components/shell/empty-state";
import { PageHeader } from "@/components/shell/page-header";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { DateTimeText } from "@/components/shell/date-time-text";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { useLiveList } from "@/platform/realtime/live";
import { FormField, NativeSelect, useAction } from "@/modules/org/components/form-bits";
import { useMediaQuery } from "@/modules/org/components/roster-bits";
import { formatDate } from "@/platform/time/format";
import { cn } from "@/lib/utils";
import { LIST_SHORTCUT_EVENT, useShortcutsOptional, type ListShortcutDetail } from "@/platform/shortcuts/context";
import { createDelegationAction, revokeDelegationAction, setSeenSharingAction } from "../actions";
import { ApprovalDetail } from "./approval-detail";
import { Celebration, claimCelebration } from "./celebration";
import { usePendingDecisions } from "./pending-decisions";

export interface InboxItem {
  id: string;
  type: string;
  typeLabel: string;
  title: string;
  summary: string | null;
  createdAt: Date | string;
  requesterName: string;
  requesterPhotoUrl: string | null;
  stepLabel: string;
  viaDelegationForName: string | null;
}
export interface MyRequest {
  id: string;
  typeLabel: string;
  title: string;
  summary: string | null;
  status: string;
  createdAt: Date | string;
  decidedAt: Date | string | null;
  stepCount: number;
  currentStep: number;
  currentStepLabel: string | null;
  seenBy?: { name: string; at: Date | string } | null;
}
export interface DecidedRow {
  id: string;
  typeLabel: string;
  title: string;
  status: string;
  requesterName: string;
  decision: string;
  comment: string | null;
  decidedAt: Date | string | null;
  onBehalfOfName: string | null;
}
export interface DelegationRow {
  id: string;
  direction: "outgoing" | "incoming";
  delegatorName: string;
  delegateName: string;
  startsOn: string;
  endsOn: string;
  typeLabels: string[] | null;
  reason: string | null;
  state: "active" | "scheduled" | "ended" | "revoked";
}

function setParams(patch: Record<string, string | null>, push = false) {
  const url = new URL(window.location.href);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) url.searchParams.delete(k);
    else url.searchParams.set(k, v);
  }
  if (push) window.history.pushState(window.history.state, "", url.toString());
  else window.history.replaceState(window.history.state, "", url.toString());
}

const relativeDays = (at: Date | string, now: Date) => Math.max(0, Math.floor((now.getTime() - new Date(at).getTime()) / 86_400_000));
const first = (name: string) => name.split(" ")[0] ?? name;

/**
 * Line 2 of a row: the request's own title without the name and type it repeats
 * ("Annual leave: Leah Fischer, Jan 4 – Jan 8, 2027" → "Jan 4 – Jan 8, 2027"), then its summary.
 */
function rowSentence(i: { title: string; typeLabel: string; summary?: string | null }, name: string): string {
  const sep = /^\s*[·:,]\s*|\s*[·:,]\s*$/g;
  let t = name ? i.title.replace(name, "") : i.title;
  t = t.replace(/(\s*[·:,]\s*){2,}/g, " · ").replace(sep, "").trim();
  for (const head of [i.typeLabel, i.title.split(/[:·]/)[0] ?? ""]) {
    if (head && t.toLowerCase().startsWith(head.toLowerCase().trim())) t = t.slice(head.trim().length);
  }
  t = t.trim().replace(sep, "").replace(/^(for|from|by)\b\s*/i, "").replace(/\s+(for|from|by)$/i, "").replace(sep, "").trim();
  return humanDates([t, i.summary].filter(Boolean).join(" · ") || i.title);
}

/** Module summaries sometimes carry raw dates ("2026-11-18"); say them the house way ("Wed, Nov 18"). */
function humanDates(text: string): string {
  return text.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (d) => formatDate(d, "weekday"));
}

const STATUS_WORD: Record<string, { tone: "ok" | "wait" | "bad" | "neutral"; word: string }> = {
  pending: { tone: "wait", word: "Waiting" },
  approved: { tone: "ok", word: "Approved" },
  rejected: { tone: "bad", word: "Declined" },
  cancelled: { tone: "neutral", word: "Cancelled" },
  skipped: { tone: "neutral", word: "Skipped" },
};

/** Request status in the shared vocabulary (DIRECTION-V3 §10: "Waiting", never "Pending"). */
function RequestStatus({ status }: { status: string }) {
  const s = STATUS_WORD[status];
  return s ? (
    <StatusBadge tone={s.tone} size="sm" className="shrink-0">
      {s.word}
    </StatusBadge>
  ) : (
    <StatusBadge status={status} size="sm" className="shrink-0" />
  );
}

/** Filter chip (DIRECTION-V3 §9 Filter bar): pressed = action tint; the count is part of the name. */
function Chip({ active, onClick, children, count }: { active: boolean; onClick: () => void; children: ReactNode; count?: number }) {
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
      {count !== undefined && <span className={cn("tabular text-meta font-semibold", active ? "text-action-tint-ink" : "text-ink-3")}>{count}</span>}
    </button>
  );
}

/**
 * The request list: sentence rows (face · who and what · the request in words · time), the selected row
 * raised. J / K move, Enter opens; nothing animates on keyboard moves.
 */
function RequestList<T extends { id: string }>({ items, selected, onSelect, render, label }: { items: T[]; selected: string | null; onSelect: (id: string) => void; render: (item: T) => ReactNode; label: string }) {
  const ref = useRef<HTMLUListElement>(null);
  const [focusIdx, setFocusIdx] = useState(0);
  const focus = (i: number) => {
    const el = ref.current?.querySelectorAll<HTMLButtonElement>("button[data-row]")[i];
    el?.focus();
    el?.scrollIntoView({ block: "nearest" });
  };
  const runListAction = (action: string, target: EventTarget | null): boolean => {
    if (items.length === 0) return false;
    if (action === "list.next" || action === "list.previous") {
      const n = action === "list.next" ? Math.min(items.length - 1, focusIdx + 1) : Math.max(0, focusIdx - 1);
      setFocusIdx(n);
      focus(n);
      return true;
    }
    if (action === "list.open") {
      const id = target instanceof HTMLElement && target.matches("button[data-row]") ? target.dataset.row : undefined;
      if (!id) return false;
      onSelect(id);
      return true;
    }
    return false;
  };
  const latest = useRef(runListAction);
  useEffect(() => {
    latest.current = runListAction;
  });
  const shortcuts = useShortcutsOptional();
  useEffect(() => {
    const el = ref.current;
    if (!el || !shortcuts) return;
    const on = (e: Event) => {
      const { id, target } = (e as CustomEvent<ListShortcutDetail>).detail;
      if (latest.current(id, target)) e.preventDefault();
    };
    el.addEventListener(LIST_SHORTCUT_EVENT, on);
    return () => el.removeEventListener(LIST_SHORTCUT_EVENT, on);
  }, [shortcuts]);
  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (shortcuts) return;
    const action = e.key === "j" || e.key === "ArrowDown" ? "list.next" : e.key === "k" || e.key === "ArrowUp" ? "list.previous" : null;
    if (action && runListAction(action, e.target)) e.preventDefault();
  };
  const safeIdx = Math.min(focusIdx, Math.max(0, items.length - 1));
  return (
    <ul ref={ref} data-shortcut-scope="list" className="kw-card flex flex-col p-1.5" aria-label={label} onKeyDown={onKey}>
      {items.map((it, i) => (
        <li key={it.id} className={cn(i > 0 && "border-t border-line")}>
          <button
            type="button"
            data-row={it.id}
            onClick={() => onSelect(it.id)}
            onFocus={() => setFocusIdx(i)}
            tabIndex={i === safeIdx ? 0 : -1}
            aria-current={selected === it.id ? "true" : undefined}
            className={cn(
              "block min-h-16 w-full rounded-[var(--r-tile)] px-3 py-3 text-left outline-none transition-[background-color] duration-(--dur-hover) ease-out fine:hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
              selected === it.id && "bg-raised ring-1 ring-line-strong ring-inset",
            )}
          >
            {render(it)}
          </button>
        </li>
      ))}
    </ul>
  );
}

function InboxRow({ i, timeZone, now }: { i: InboxItem; timeZone: string; now: Date }) {
  const days = relativeDays(i.createdAt, now);
  return (
    <span className="flex gap-3">
      <UserAvatar name={i.requesterName} src={i.requesterPhotoUrl} size="sm" className="mt-0.5" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="truncate text-ui text-ink">
            <span className="font-semibold">{i.requesterName}</span>
            <span className="text-ink-2"> · {i.typeLabel}</span>
          </span>
          <span className={cn("tabular shrink-0 text-meta", days >= 3 ? "font-semibold text-wait-ink" : "text-ink-2")}>
            {days >= 3 ? `Waiting ${days} days` : <DateTimeText value={i.createdAt} timeZone={timeZone} format="relative" />}
          </span>
        </span>
        <span className="mt-0.5 line-clamp-2 text-body text-ink-2">
          {rowSentence(i, i.requesterName)}
          {i.viaDelegationForName ? ` · for ${i.viaDelegationForName}` : ""}
        </span>
      </span>
    </span>
  );
}

/** List beside the decision pane (record-review split); below 1024px the pane is a full sheet with the decision in the thumb zone. */
function SplitPane({ list, detail, hasSelection, onClose, title, forceSheet, emptyHint }: { list: ReactNode; detail: ReactNode; hasSelection: boolean; onClose: () => void; title: string; forceSheet?: boolean; emptyHint?: string }) {
  const wide = useMediaQuery("(min-width: 1024px)");
  const phone = !useMediaQuery("(min-width: 768px)");
  const inline = wide && !forceSheet;
  return (
    <>
      <div className={cn("grid grid-cols-1 gap-6", inline && "lg:grid-cols-[minmax(22rem,28rem)_minmax(0,1fr)]")}>
        <div className="min-w-0">{list}</div>
        {inline && (
          <div className="min-w-0">
            {hasSelection ? (
              <div className="kw-card p-6 lg:sticky lg:top-[calc(var(--topbar-h)+1.25rem)]">{detail}</div>
            ) : (
              <div className="flex min-h-40 items-center gap-3 rounded-[var(--r-card)] border border-dashed border-line-strong px-6 py-8 text-body text-ink-2">
                <MousePointerClick className="size-5 shrink-0 text-ink-3" aria-hidden />
                {emptyHint ?? "Pick a request to see it here."}
              </div>
            )}
          </div>
        )}
      </div>
      {!inline && (
        <Sheet open={hasSelection} onOpenChange={(o) => !o && onClose()}>
          <SheetContent side={phone ? "bottom" : "right"} className={cn("overflow-y-auto overscroll-contain px-5 pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] md:px-6 md:pt-8", phone && "max-h-[92dvh]")}>
            <SheetTitle className="sr-only">{title}</SheetTitle>
            <SheetDescription className="sr-only">Request details and your decision.</SheetDescription>
            {detail}
          </SheetContent>
        </Sheet>
      )}
    </>
  );
}

function SeenSettings({ initial }: { initial: boolean }) {
  const { run, pending } = useAction();
  const [on, setOn] = useState(initial);
  return (
    <section aria-labelledby="seen-title" className="kw-card p-5 md:p-6" id="seen-settings">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="seen-title" className="flex items-center gap-2 text-row text-ink">
            <Eye aria-hidden className="size-[1.125rem] text-a-blue" /> Seen receipts
          </h2>
          <p className="mt-1 max-w-[56ch] text-body text-ink-2">
            When you open a request, the person who sent it sees “Seen by you” and the time. The portal does not track anything else. Turn it off and nothing is recorded for you.
          </p>
        </div>
        <Switch
          id="seen-switch"
          aria-label="Show Seen receipts to people whose requests you open"
          checked={on}
          disabled={pending}
          onCheckedChange={async (v) => {
            setOn(v);
            const ok = await run(() => setSeenSharingAction({ shareSeen: v }), { success: v ? "Seen receipts on" : "Seen receipts off" });
            if (!ok) setOn(!v);
          }}
        />
      </div>
    </section>
  );
}

function DelegationPanel({ delegations, people, types, today, timeZone, shareSeen }: { delegations: DelegationRow[]; people: { id: string; name: string }[]; types: { type: string; label: string }[]; today: string; timeZone: string; shareSeen: boolean }) {
  const { run, pending, errorFor } = useAction();
  const [delegateId, setDelegateId] = useState("");
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState("");
  const [allTypes, setAllTypes] = useState(true);
  const [picked, setPicked] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const outgoing = delegations.filter((d) => d.direction === "outgoing");
  const incoming = delegations.filter((d) => d.direction === "incoming");
  const stateWord: Record<DelegationRow["state"], { tone: "ok" | "info" | "neutral"; word: string }> = {
    active: { tone: "ok", word: "On now" },
    scheduled: { tone: "info", word: "Starts later" },
    ended: { tone: "neutral", word: "Ended" },
    revoked: { tone: "neutral", word: "Stopped" },
  };
  const row = (d: DelegationRow) => {
    const other = d.direction === "outgoing" ? d.delegateName : d.delegatorName;
    return (
      <li key={d.id} className="flex flex-wrap items-center gap-3 py-3">
        <UserAvatar name={other} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block text-ui font-semibold text-ink">{d.direction === "outgoing" ? `${other} decides for you` : `You decide for ${other}`}</span>
          <span className="block text-meta text-ink-2">
            {formatDate(d.startsOn, "weekday")} – {formatDate(d.endsOn, "weekday")} · {d.typeLabels ? d.typeLabels.join(", ") : "every request their role allows"}
            {d.reason ? ` · ${d.reason}` : ""}
          </span>
        </span>
        <StatusBadge tone={stateWord[d.state].tone} size="sm">
          {stateWord[d.state].word}
        </StatusBadge>
        {d.direction === "outgoing" && (d.state === "active" || d.state === "scheduled") && (
          <ConfirmDialog
            trigger={
              <Button size="sm" variant="danger">
                Stop
              </Button>
            }
            title={`Stop sending your approvals to ${d.delegateName}?`}
            description="Requests come back to you straight away. Decisions they already made stay."
            confirmLabel="Stop sending"
            destructive
            onConfirm={async () => Boolean(await run(() => revokeDelegationAction({ delegationId: d.id }), { success: "Approvals back with you" }))}
          />
        )}
      </li>
    );
  };
  const who = people.find((p) => p.id === delegateId)?.name;
  const ready = Boolean(delegateId && endsOn && (allTypes || picked.length > 0));
  const missing = !delegateId ? "Pick a person to continue." : !endsOn ? "Pick the last day to continue." : !allTypes && picked.length === 0 ? "Pick at least one kind of request." : null;
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[7fr_5fr]">
      <section aria-labelledby="dg-title" className="kw-card p-5 md:p-6">
        <h2 id="dg-title" className="flex items-center gap-2 text-section text-ink">
          <UserRoundCheck aria-hidden className="size-5 text-a-blue" /> Send your approvals to someone while you’re away
        </h2>
        <p className="mt-1 max-w-[56ch] text-body text-ink-2">Someone you trust decides the requests waiting for you. Both names go on every decision.</p>
        <form
          className="mt-5 max-w-[35rem] space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(() => createDelegationAction({ delegateId, startsOn, endsOn, types: allTypes ? null : picked, reason: reason || undefined }), { success: `Approvals go to ${who ?? "them"}. They’ve been told.` });
            if (ok) {
              setDelegateId("");
              setEndsOn("");
              setReason("");
            }
          }}
        >
          <FormField label="Who decides for you" htmlFor="dg-who" error={errorFor("delegateId")}>
            <NativeSelect id="dg-who" value={delegateId} onChange={(e) => setDelegateId(e.target.value)}>
              <option value="">Choose a person</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="First day" htmlFor="dg-from" error={errorFor("startsOn")}>
              <Input id="dg-from" type="date" value={startsOn} min={today} onChange={(e) => setStartsOn(e.target.value)} />
            </FormField>
            <FormField label="Last day" htmlFor="dg-to" error={errorFor("endsOn")}>
              <Input id="dg-to" type="date" value={endsOn} min={startsOn} onChange={(e) => setEndsOn(e.target.value)} />
            </FormField>
          </div>
          {startsOn && endsOn && endsOn >= startsOn && (
            <p className="text-meta text-ink-2" aria-live="polite">
              {formatDate(startsOn, "long")} to {formatDate(endsOn, "long")}
            </p>
          )}
          <fieldset className="space-y-2 border-t border-line pt-4">
            <legend className="text-label text-ink">Which requests</legend>
            <label className="flex min-h-11 items-center gap-2.5 text-body text-ink">
              <Checkbox checked={allTypes} onCheckedChange={(c) => setAllTypes(c === true)} />
              Everything their role allows
            </label>
            <p className="text-meta text-ink-2">Payroll, expenses and profile changes stay with you unless they can approve those too.</p>
            {!allTypes && (
              <div className="grid grid-cols-1 gap-1 pl-6 sm:grid-cols-2">
                {types.map((t) => (
                  <label key={t.type} className="flex min-h-11 items-center gap-2.5 text-body text-ink">
                    <Checkbox checked={picked.includes(t.type)} onCheckedChange={(c) => setPicked((p) => (c ? [...p, t.type] : p.filter((x) => x !== t.type)))} />
                    {t.label}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <FormField label="Note (optional)" htmlFor="dg-reason">
            <Input id="dg-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Annual leave" />
          </FormField>
          <div className="flex flex-col-reverse gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-meta text-ink-2" aria-live="polite">
              {ready ? `${who ?? "They"} starts deciding the moment you save.` : missing}
            </span>
            <Button type="submit" variant="primary" disabled={pending || !ready}>
              {pending ? <Spinner data-icon="inline-start" /> : <Send data-icon="inline-start" />}
              Send my approvals
            </Button>
          </div>
        </form>
      </section>
      <div className="space-y-6">
        <SeenSettings initial={shareSeen} />
        <section aria-labelledby="dg-out" className="kw-card p-5 md:p-6">
          <h3 id="dg-out" className="text-row text-ink">
            Who decides for you
          </h3>
          {outgoing.length ? <ul className="mt-1 divide-y divide-line">{outgoing.map(row)}</ul> : <p className="mt-1 text-body text-ink-2">Nobody. Requests come to you.</p>}
        </section>
        <section aria-labelledby="dg-in" className="kw-card p-5 md:p-6">
          <h3 id="dg-in" className="text-row text-ink">
            Who you decide for
          </h3>
          {incoming.length ? <ul className="mt-1 divide-y divide-line">{incoming.map(row)}</ul> : <p className="mt-1 text-body text-ink-2">Nobody has sent you their approvals.</p>}
          <p className="mt-3 text-meta text-ink-2">Dates are in {timeZone.replace(/_/g, " ")} time.</p>
        </section>
      </div>
    </div>
  );
}

export function ApprovalsView({
  inbox,
  mine,
  decided,
  delegations,
  people,
  types,
  timeZone,
  today,
  initialTab,
  initialRequest,
  shareSeen = true,
}: {
  inbox: InboxItem[];
  mine: MyRequest[];
  decided: DecidedRow[];
  delegations: DelegationRow[];
  people: { id: string; name: string }[];
  types: { type: string; label: string }[];
  timeZone: string;
  today: string;
  initialTab: string;
  initialRequest: string | null;
  shareSeen?: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState(initialTab);
  const [picked, setPicked] = useState<string | null>(initialRequest);
  const [typeFilter, setTypeFilter] = useState("all");
  const [view, setView] = useState<"list" | "board">("list");
  const [now] = useState(() => new Date());
  const [cleared, setCleared] = useState(0);
  const [celebrate, setCelebrate] = useState(false);
  const wide = useMediaQuery("(min-width: 1024px)");

  const qc = useQueryClient();
  const refreshAll = useCallback(() => {
    router.refresh();
    void qc.invalidateQueries({ queryKey: ["approvals"] });
  }, [router, qc]);
  useLiveList("approvals", { types: ["approval.updated"], onChange: refreshAll });

  const select = useCallback((id: string | null) => {
    setPicked(id);
    setParams({ request: id }, Boolean(id));
  }, []);

  const { hidden, queueDecision } = usePendingDecisions({
    onSettled: refreshAll,
    onRestore: (id) => {
      setCleared((n) => Math.max(0, n - 1));
      setTab("inbox");
      select(id);
    },
  });

  useEffect(() => {
    const onPop = () => setPicked(new URL(window.location.href).searchParams.get("request"));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const visible = useMemo(() => inbox.filter((i) => !hidden.has(i.id)), [inbox, hidden]);
  const inboxTypes = useMemo(() => [...new Map(visible.map((i) => [i.type, i.typeLabel])).entries()], [visible]);
  const typeCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of visible) m.set(i.type, (m.get(i.type) ?? 0) + 1);
    return m;
  }, [visible]);
  const filteredInbox = typeFilter === "all" || !typeCounts.has(typeFilter) ? visible : visible.filter((i) => i.type === typeFilter);
  const stages = useMemo(() => {
    const m = new Map<string, InboxItem[]>();
    for (const i of filteredInbox) m.set(i.stepLabel, [...(m.get(i.stepLabel) ?? []), i]);
    return [...m.entries()];
  }, [filteredInbox]);
  const activeIncoming = delegations.filter((d) => d.direction === "incoming" && d.state === "active").length;
  const pendingMine = mine.filter((m) => m.status === "pending").length;

  // Desktop: the first waiting request opens by itself, so the decision is on screen.
  const auto = wide && tab === "inbox" && view === "list" && (!picked || hidden.has(picked)) ? (filteredInbox[0]?.id ?? null) : null;
  const selected = picked && !hidden.has(picked) ? picked : auto;
  useEffect(() => {
    if (auto) setParams({ request: auto });
  }, [auto]);


  const oldest = visible.length ? visible.reduce((a, b) => (new Date(a.createdAt) < new Date(b.createdAt) ? a : b)) : null;
  const oldestAge = oldest ? relativeDays(oldest.createdAt, now) : 0;
  const standfirst =
    visible.length > 0
      ? `${visible.length === 1 ? "1 request is" : `${visible.length} requests are`} waiting for you. The oldest is ${first(oldest!.requesterName)}’s ${oldest!.typeLabel.toLowerCase()}, sent ${oldestAge === 0 ? "today" : oldestAge === 1 ? "yesterday" : `${oldestAge} days ago`}. Each one shows the dates, the balance and who else is away.`
      : pendingMine > 0
        ? `Nothing is waiting for you. ${pendingMine === 1 ? "1 of your own requests is" : `${pendingMine} of your own requests are`} still on the way.`
        : "Nothing is waiting for you. Leave, fixes to a day, expenses and reviews that need your answer appear here.";

  const decideInList = (id: string) => (decision: "approved" | "rejected", comment: string | null, meta: { title: string; requesterName: string }) => {
    queueDecision({ id, title: meta.title, requesterName: meta.requesterName }, decision, comment);
    setCleared((n) => n + 1);
    // Inbox cleared: the success state, and the one celebration of the day (D3/D4).
    if (visible.every((i) => i.id === id) && claimCelebration("inbox-cleared", today)) setCelebrate(true);
    if (!wide) select(null);
  };
  const openSeenSettings = () => {
    setTab("delegation");
    setPicked(null);
    setParams({ tab: "delegation", request: null });
    requestAnimationFrame(() => document.getElementById("seen-switch")?.focus());
  };
  const detailFor = (id: string | null, mode: "decide" | "mine" | "view") =>
    id ? (
      <ApprovalDetail
        key={id}
        requestId={id}
        timeZone={timeZone}
        shareSeen={shareSeen}
        onSeenSettings={mode === "decide" ? openSeenSettings : undefined}
        onDecide={mode === "decide" ? decideInList(id) : undefined}
        onChanged={mode !== "view" ? () => router.refresh() : undefined}
        onDecided={mode === "mine" ? () => setTimeout(() => select(null), 1200) : undefined}
      />
    ) : null;
  const selectedTitle = [...inbox, ...mine, ...decided].find((x) => x.id === selected)?.title ?? "Request";

  return (
    <>
      <PageHeader breadcrumbs={[{ label: "Inbox", href: "/inbox" }, { label: "Approvals" }]} title="Approvals" standfirst={standfirst} />
      <Tabs
        value={tab}
        onValueChange={(t) => {
          setTab(t);
          setPicked(null);
          setParams({ tab: t, request: null });
        }}
        className="kw-settle gap-5"
        style={{ "--i": 1 } as React.CSSProperties}
      >
        <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
          <TabsList variant="line" data-tour="approvals.tabs" className="h-auto w-max p-0">
            <TabsTrigger value="inbox" className="coarse:min-h-11">
              Waiting for you <span className="tabular text-meta text-ink-2">{visible.length}</span>
            </TabsTrigger>
            <TabsTrigger value="mine" className="coarse:min-h-11">
              Your requests {pendingMine > 0 && <span className="tabular text-meta text-ink-2">{pendingMine}</span>}
            </TabsTrigger>
            <TabsTrigger value="decided" className="coarse:min-h-11">
              Decided by you
            </TabsTrigger>
            <TabsTrigger value="delegation" data-tour="approvals.delegation" className="coarse:min-h-11">
              While you’re away {activeIncoming > 0 && <span className="size-2 rounded-full bg-a-blue" aria-label="Someone sent you their approvals" />}
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="inbox" className="space-y-4">
          {visible.length === 0 ? (
            <div className="relative">
              <Celebration run={celebrate} />
              <EmptyState
                icon={cleared > 0 ? CheckCheck : Inbox}
                hue={cleared > 0 ? "green" : "blue"}
                title={cleared > 0 ? "You’re all caught up." : "Nothing is waiting for you."}
                description={
                  cleared > 0
                    ? `You answered ${cleared} ${cleared === 1 ? "request" : "requests"} just now. New requests appear here and in your Inbox.`
                    : "When someone asks for leave, a fix to their day, an expense or a review that needs you, it appears here with everything you need to decide."
                }
              />
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show requests of type">
                  <Chip active={typeFilter === "all"} onClick={() => setTypeFilter("all")} count={visible.length}>
                    All
                  </Chip>
                  {inboxTypes.map(([t, l]) => (
                    <Chip key={t} active={typeFilter === t} onClick={() => setTypeFilter(t)} count={typeCounts.get(t)}>
                      {l}
                    </Chip>
                  ))}
                </div>
                <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={view} onValueChange={(v) => v && setView(v as "list" | "board")} aria-label="Show as" className="ml-auto hidden md:flex">
                  <ToggleGroupItem value="list" className="px-3 text-ui">
                    List
                  </ToggleGroupItem>
                  <ToggleGroupItem value="board" className="px-3 text-ui">
                    By step
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
              {view === "list" ? (
                <SplitPane
                  hasSelection={Boolean(selected)}
                  onClose={() => select(null)}
                  title={selectedTitle}
                  emptyHint="Pick a request to see the dates, the balance and who else is away."
                  list={<RequestList label="Requests waiting for you" items={filteredInbox} selected={selected} onSelect={select} render={(i) => <InboxRow i={i} timeZone={timeZone} now={now} />} />}
                  detail={detailFor(selected, "decide")}
                />
              ) : (
                <>
                  <div className="-mx-4 overflow-x-auto px-4 md:-mx-8 md:px-8">
                    <div className="grid auto-cols-[minmax(19rem,1fr)] grid-flow-col gap-6 pb-2" aria-label="Requests by step">
                      {stages.map(([stage, items]) => (
                        <section key={stage} aria-labelledby={`stage-${stage}`} className="min-w-0 space-y-2">
                          <h3 id={`stage-${stage}`} className="flex items-baseline gap-2 text-row text-ink">
                            {stage} <span className="tabular text-meta text-ink-2">{items.length}</span>
                          </h3>
                          <RequestList label={`${stage} requests`} items={items} selected={selected} onSelect={select} render={(i) => <InboxRow i={i} timeZone={timeZone} now={now} />} />
                        </section>
                      ))}
                    </div>
                  </div>
                  <SplitPane hasSelection={Boolean(selected)} onClose={() => select(null)} title={selectedTitle} list={null} detail={detailFor(selected, "decide")} forceSheet />
                </>
              )}
            </>
          )}
        </TabsContent>

        <TabsContent value="mine">
          {mine.length === 0 ? (
            <EmptyState icon={Send} hue="blue" title="You haven’t sent any requests yet." description="Leave, fixes to a day and profile changes you send appear here, with who has seen them and their answer." />
          ) : (
            <SplitPane
              hasSelection={Boolean(selected)}
              onClose={() => select(null)}
              title={selectedTitle}
              emptyHint="Pick one of your requests to see where it is."
              list={
                <RequestList
                  label="Your requests"
                  items={mine}
                  selected={selected}
                  onSelect={select}
                  render={(m) => (
                    <span className="block">
                      <span className="flex items-start justify-between gap-3">
                        <span className="min-w-0">
                          <span className="block truncate text-ui font-semibold text-ink">{m.typeLabel}</span>
                          <span className="block truncate text-body text-ink-2">{rowSentence(m, "")}</span>
                        </span>
                        <RequestStatus status={m.status} />
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-2 text-meta text-ink-2">
                        <span>
                          Sent <DateTimeText value={m.createdAt} timeZone={timeZone} format="relative" />
                        </span>
                        {m.status === "pending" && m.seenBy ? (
                          <span className="inline-flex items-center gap-1 text-info-ink">
                            <CheckCheck aria-hidden className="size-4" /> Seen by {m.seenBy.name}
                          </span>
                        ) : m.status === "pending" && m.currentStepLabel ? (
                          <span className="inline-flex items-center gap-1">
                            <CalendarClock aria-hidden className="size-4" /> {m.currentStepLabel}
                          </span>
                        ) : null}
                      </span>
                    </span>
                  )}
                />
              }
              detail={detailFor(selected, "mine")}
            />
          )}
        </TabsContent>

        <TabsContent value="decided">
          {decided.length === 0 ? (
            <EmptyState icon={CheckCheck} hue="green" title="You haven’t decided any requests yet." description="Requests you approve or decline are kept here, so you can look back at what you said." />
          ) : (
            <SplitPane
              hasSelection={Boolean(selected)}
              onClose={() => select(null)}
              title={selectedTitle}
              emptyHint="Pick a request to see what you decided."
              list={
                <RequestList
                  label="Requests you decided"
                  items={decided}
                  selected={selected}
                  onSelect={select}
                  render={(d) => (
                    <span className="flex gap-3">
                      <UserAvatar name={d.requesterName} size="sm" className="mt-0.5" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-3">
                          <span className="truncate text-ui text-ink">
                            <span className="font-semibold">{d.requesterName}</span>
                            <span className="text-ink-2"> · {d.typeLabel}</span>
                          </span>
                          <RequestStatus status={d.decision} />
                        </span>
                        <span className="block truncate text-body text-ink-2">{rowSentence(d, d.requesterName)}</span>
                        <span className="block text-meta text-ink-2">
                          <DateTimeText value={d.decidedAt} timeZone={timeZone} format="relative" />
                          {d.onBehalfOfName ? ` · for ${d.onBehalfOfName}` : ""}
                        </span>
                      </span>
                    </span>
                  )}
                />
              }
              detail={detailFor(selected, "view")}
            />
          )}
        </TabsContent>

        <TabsContent value="delegation">
          <DelegationPanel delegations={delegations} people={people} types={types} today={today} timeZone={timeZone} shareSeen={shareSeen} />
        </TabsContent>
      </Tabs>
    </>
  );
}
