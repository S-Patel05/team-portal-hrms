"use client";

import { useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { ArrowRight, CalendarDays, CalendarClock, Check, CircleCheck, CircleX, Eye, EyeOff, Hourglass, MessageSquareQuote, PartyPopper, Route, TreePalm, TriangleAlert, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { ErrorState } from "@/components/shell/error-state";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { DateTimeText } from "@/components/shell/date-time-text";
import { KeyValueGrid } from "@/components/shell/key-value-grid";
import { UnitBlocks } from "@/components/shell/unit-blocks";
import { RouteLine, type RouteStation } from "@/components/shell/route-line";
import { ReceiptTrail, type Receipt } from "@/components/shell/receipt-trail";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { ShortcutKeys } from "@/components/shell/shortcut-keys";
import { FIELD_LABELS } from "@/modules/org/fields";
import { useAction } from "@/modules/org/components/form-bits";
import { formatDate } from "@/platform/time/format";
import { useShortcutBindings, useShortcutHandler } from "@/platform/shortcuts/context";
import { cn } from "@/lib/utils";
import { cancelApprovalAction, decideApprovalAction, getRequestDetailAction } from "../actions";
import type { DecisionContext, LeaveDecisionContext } from "../context";
import type { Decision } from "./pending-decisions";

type Detail = Extract<Awaited<ReturnType<typeof getRequestDetailAction>>, { ok: true }>["data"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const first = (name: string) => name.split(" ")[0] ?? name;
const fmtDays = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1).replace(/\.0$/, "")} ${n === 1 ? "day" : "days"}`;
const plainRange = (a: string, b: string) => (a === b ? formatDate(a, "weekday") : `${formatDate(a, "weekday")} – ${formatDate(b, "weekday")}`);

/** Plain words for the keys modules put on a request (never raw codes: "Units 10", "Leave Type Code"). */
const KEY_WORDS: Record<string, string> = {
  workDate: "Day",
  periodMonth: "Month",
  leftOutCount: "People not paid this month",
  reasons: "Why it needs a decision",
  reason: "Reason",
  startDate: "First day",
  endDate: "Last day",
  units: "Length",
  leaveTypeCode: "Leave type",
};

function factValue(key: string, v: unknown): string {
  if (key === "units" && typeof v === "number") return fmtDays(v / 2);
  if (key === "leaveTypeCode" && typeof v === "string") return v.replace(/[_-]/g, " ").replace(/^./, (c) => c.toUpperCase());
  if (Array.isArray(v)) return v.map(String).join(", ").replace(/^./, (c) => c.toUpperCase());
  if (typeof v === "string" && ISO_DATE.test(v)) return formatDate(v, /month$/i.test(key) ? "month" : "weekday");
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}

/** Profile changes as now → requested; other types as plain facts (no ids, no money, no codes). */
function Payload({ type, data, hide }: { type: string; data: Record<string, unknown>; hide: boolean }) {
  if (type === "org.profile_change") {
    const changes = (data.changes ?? {}) as Record<string, unknown>;
    const previous = (data.previous ?? {}) as Record<string, unknown>;
    const show = (v: unknown, key: string) => (v === null || v === undefined || v === "" ? null : factValue(key, v));
    return (
      <div className="space-y-3">
        <ul className="divide-y divide-line rounded-[var(--r-tile)] border border-line" aria-label="Requested changes">
          {Object.entries(changes).map(([k, v]) => (
            <li key={k} className="grid gap-1 px-4 py-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-baseline sm:gap-4">
              <span className="text-meta font-semibold text-ink-2">{FIELD_LABELS[k] ?? k}</span>
              <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-body">
                <span className="text-ink-2">{show(previous[k], k) ?? <em className="not-italic text-ink-3">Empty</em>}</span>
                <ArrowRight aria-label="changes to" className="size-4 shrink-0 self-center text-ink-3" />
                <span className="font-semibold text-ink">{show(v, k) ?? <em className="not-italic font-normal text-ink-3">Cleared</em>}</span>
              </span>
            </li>
          ))}
        </ul>
        {typeof data.reason === "string" && <Quote>{data.reason}</Quote>}
      </div>
    );
  }
  if (hide) return null;
  // Money, pricing and secret-looking keys never show here (modules render those behind their own
  // permissions, PROP-04 / ORG-09); ids mean nothing to an approver.
  const facts = Object.entries(data).filter(
    ([k, v]) =>
      (["string", "number", "boolean"].includes(typeof v) || (Array.isArray(v) && v.every((x) => typeof x === "string"))) &&
      !/(price|pricing|amount|rate|salary|iban|account|secret|token|cost|fee|net|gross|usd|pkr)/i.test(k) &&
      !/id$/i.test(k) &&
      !/By$/.test(k) &&
      !(typeof v === "string" && UUID.test(v)),
  );
  if (facts.length === 0) return null;
  return <KeyValueGrid items={facts.map(([k, v]) => ({ label: KEY_WORDS[k] ?? k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()), value: factValue(k, v) }))} />;
}

function Quote({ children, who }: { children: ReactNode; who?: string }) {
  return (
    <figure className="flex gap-3 rounded-[var(--r-tile)] bg-raised px-4 py-3">
      <MessageSquareQuote aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-3" />
      <div className="min-w-0">
        <blockquote className="text-body text-ink">{children}</blockquote>
        {who && <figcaption className="mt-1 text-meta text-ink-2">{who}</figcaption>}
      </div>
    </figure>
  );
}

/** One fact said as a sentence, with an icon that echoes its tone (never carries it alone). */
function CheckLine({ icon: Icon, tone = "neutral", children }: { icon: typeof Check; tone?: "ok" | "wait" | "info" | "neutral"; children: ReactNode }) {
  const color = { ok: "text-ok-solid", wait: "text-wait-solid", info: "text-info-solid", neutral: "text-ink-3" }[tone];
  return (
    <li className="flex gap-3 py-2.5 text-body text-ink">
      <Icon aria-hidden className={cn("mt-0.5 size-[1.125rem] shrink-0", color)} />
      <span className="min-w-0">{children}</span>
    </li>
  );
}

const DAY_LOOK: Record<LeaveDecisionContext["strip"][number]["kind"], { box: string; word: string }> = {
  leave: { box: "border-a-teal bg-a-teal-tile text-ink", word: "Leave day" },
  half: { box: "border-a-teal text-ink [background:linear-gradient(90deg,var(--a-teal-tile)_50%,var(--surface)_50%)]", word: "Half day" },
  weekend: { box: "border-line text-ink-3 [&>.fill]:hatch [&>.fill]:text-line-strong", word: "Weekend, not counted" },
  holiday: { box: "border-[color-mix(in_oklab,var(--a-red)_45%,var(--line))] text-a-red [&>.fill]:hatch [&>.fill]:text-[color-mix(in_oklab,var(--a-red)_35%,transparent)]", word: "Public holiday, not counted" },
  off: { box: "border-line border-dashed text-ink-3", word: "Not counted" },
};

/** The request's days as chips (DIRECTION-V3 §9 Dates): weekends hatched and never painted as taken, holidays labelled, teammates away marked. */
function DayStrip({ strip }: { strip: LeaveDecisionContext["strip"] }) {
  const anyAway = strip.some((d) => d.away.length > 0);
  return (
    <div className="space-y-2">
      <ul className="flex flex-wrap gap-1.5" aria-label="Days in this request">
        {strip.map((d) => {
          const look = DAY_LOOK[d.kind];
          const label = `${formatDate(d.date, "long")}: ${d.holidayName ? `${d.holidayName}, not counted` : look.word}${d.away.length ? `. Also away: ${d.away.join(", ")}` : ""}`;
          return (
            <li key={d.date} className="relative" title={label}>
              <span className={cn("relative flex h-14 w-11 flex-col items-center justify-center overflow-hidden rounded-[10px] border-[1.5px] text-center", look.box)}>
                <span aria-hidden className="fill absolute inset-0" />
                <span aria-hidden className="relative text-meta leading-none font-medium">{formatDate(d.date, "weekday").slice(0, 3)}</span>
                <span aria-hidden className="tabular relative mt-1 text-ui leading-none font-semibold">{Number(d.date.slice(8))}</span>
                <span className="sr-only">{label}</span>
              </span>
              {d.away.length > 0 && (
                <span aria-hidden className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-full bg-wait-solid text-[0.6875rem] leading-none font-bold text-surface ring-2 ring-surface">
                  {d.away.length}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <p aria-hidden className="flex flex-wrap gap-x-4 gap-y-1 text-meta text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-3 rounded-[3px] border-[1.5px] border-a-teal bg-a-teal-tile" /> Leave day
        </span>
        {strip.some((d) => d.kind === "weekend" || d.kind === "holiday" || d.kind === "off") && (
          <span className="inline-flex items-center gap-1.5">
            <span className="hatch size-3 rounded-[3px] border border-line text-line-strong" /> Not counted
          </span>
        )}
        {anyAway && (
          <span className="inline-flex items-center gap-1.5">
            <span className="size-3 rounded-full bg-wait-solid" /> Teammates away
          </span>
        )}
      </p>
    </div>
  );
}

function LeaveContext({ c, requesterName }: { c: LeaveDecisionContext; requesterName: string }) {
  const who = first(requesterName);
  const approved = c.teammatesOut.filter((t) => t.status === "approved");
  const waiting = c.teammatesOut.filter((t) => t.status === "pending");
  const total = c.balance ? Math.max(c.balance.total ?? 0, c.balance.before) : 0;
  return (
    <section aria-label="Before you decide" className="space-y-4">
      <DayStrip strip={c.strip} />
      <ul className="divide-y divide-line">
        <CheckLine icon={CalendarDays} tone="info">
          <strong className="font-semibold">{plainRange(c.startDate, c.endDate)}</strong> · {fmtDays(c.days)} of {c.leaveTypeName.toLowerCase()}
          {!c.paid && " (unpaid)"}.
        </CheckLine>
        {c.holidays.map((h) => (
          <CheckLine key={h.date} icon={TreePalm}>
            {formatDate(h.date, "weekday")} is {h.name}, so it is not counted.
          </CheckLine>
        ))}
        {c.balance && !c.balance.unlimited && (
          <li className="py-3">
            <p className="mb-2 flex gap-3 text-body text-ink">
              <Hourglass aria-hidden className={cn("mt-0.5 size-[1.125rem] shrink-0", c.balance.after < 0 ? "text-wait-solid" : "text-ok-solid")} />
              <span>
                <strong className="tabular font-semibold">
                  {fmtDays(c.balance.before)} → {fmtDays(c.balance.after)}
                </strong>{" "}
                of {c.leaveTypeName.toLowerCase()} left for {who} after this.
                {c.balance.after < 0 && " This goes below zero. You can still approve it."}
              </span>
            </p>
            {total > 0 && c.balance.after >= 0 && <UnitBlocks className="pl-[1.875rem]" left={c.balance.after} total={total} colorClass="text-a-teal" />}
          </li>
        )}
        {c.balance?.unlimited && <CheckLine icon={Hourglass}>{c.leaveTypeName} has no yearly limit.</CheckLine>}
        <li className="py-2.5">
          <p className="flex gap-3 text-body text-ink">
            <Users aria-hidden className={cn("mt-0.5 size-[1.125rem] shrink-0", approved.length ? "text-wait-solid" : "text-ok-solid")} />
            <span>
              {c.teammatesOut.length === 0
                ? "Nobody else on the team is away on these days."
                : approved.length
                  ? `${approved.length === 1 ? "1 teammate is" : `${approved.length} teammates are`} also away${waiting.length ? `, and ${waiting.length} more ${waiting.length === 1 ? "is" : "are"} waiting for an answer` : ""}.`
                  : `${waiting.length === 1 ? "1 teammate has" : `${waiting.length} teammates have`} asked for some of these days too. Not approved yet.`}
            </span>
          </p>
          {c.teammatesOut.length > 0 && (
            <ul className="mt-2 space-y-1.5 pl-[1.875rem]">
              {c.teammatesOut.slice(0, 5).map((t) => (
                <li key={`${t.id}-${t.status}`} className="flex items-center gap-2.5 text-body">
                  <UserAvatar name={t.name} src={t.image} size="xs" />
                  <span className="min-w-0">
                    <span className="font-medium text-ink">{t.name}</span>
                    <span className="text-ink-2">
                      {" "}
                      · {plainRange(t.from, t.to)}
                      {t.typeName ? ` · ${t.typeName}` : ""}
                    </span>
                  </span>
                  {t.status === "pending" && (
                    <StatusBadge tone="wait" size="sm" className="ml-auto">
                      Waiting
                    </StatusBadge>
                  )}
                </li>
              ))}
            </ul>
          )}
        </li>
        <CheckLine icon={CalendarClock} tone={c.noticeDays < 1 ? "wait" : "neutral"}>
          {c.noticeDays <= 0 ? "Sent on or after the first day." : `Asked ${c.noticeDays} ${c.noticeDays === 1 ? "day" : "days"} ahead.`}
        </CheckLine>
      </ul>
      {c.reason && <Quote who={`${requesterName}’s reason`}>{c.reason}</Quote>}
    </section>
  );
}

function ContextBlock({ context, requesterName }: { context: DecisionContext | null; requesterName: string }) {
  if (!context) return null;
  if (context.kind === "leave") return <LeaveContext c={context} requesterName={requesterName} />;
  return (
    <section aria-label="Before you decide" className="space-y-3">
      <ul className="divide-y divide-line">
        <CheckLine icon={CalendarDays} tone="info">
          Fix for <strong className="font-semibold">{formatDate(context.workDate, "long")}</strong>.
        </CheckLine>
      </ul>
      {context.changes.length > 0 && (
        <ul className="divide-y divide-line rounded-[var(--r-tile)] border border-line" aria-label="Requested change">
          {context.changes.map((ch) => (
            <li key={ch.label} className="grid grid-cols-[7rem_minmax(0,1fr)] items-baseline gap-4 px-4 py-3">
              <span className="text-meta font-semibold text-ink-2">{ch.label}</span>
              <span className="tabular flex flex-wrap items-baseline gap-2 text-body">
                <span className="text-ink-2">{ch.before}</span>
                <ArrowRight aria-label="changes to" className="size-4 self-center text-ink-3" />
                <span className="font-semibold text-ink">{ch.after}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-meta text-ink-2">The original record stays on file. Approving adds the change next to it.</p>
      {context.reason && <Quote who={`${requesterName}’s reason`}>{context.reason}</Quote>}
    </section>
  );
}

const STEP_STATE: Record<string, RouteStation["state"]> = { approved: "done", rejected: "blocked", pending: "wait", skipped: "todo" };

function stepStations(detail: Detail, timeZone: string): RouteStation[] {
  const { request: r, steps } = detail;
  const sent: RouteStation = { key: "sent", name: `${first(r.requesterName)} sent it`, when: <DateTimeText value={r.createdAt} timeZone={timeZone} format="relative" />, state: "done" };
  return [
    sent,
    ...steps.map<RouteStation>((s) => {
      const current = r.status === "pending" && s.stepIndex === r.currentStep;
      const state: RouteStation["state"] = s.status === "pending" ? (current ? "wait" : "todo") : (STEP_STATE[s.status] ?? "todo");
      const who = s.decidedByName ? `${s.decidedByName}${s.decidedOnBehalfOfName ? ` for ${s.decidedOnBehalfOfName}` : ""}` : s.approvers.length === 1 ? s.approvers[0]!.name : `any of ${s.approvers.length} people`;
      const verb = s.status === "approved" ? "Approved by" : s.status === "rejected" ? "Declined by" : s.status === "skipped" ? "Skipped:" : current ? "Waiting for" : "Then";
      return {
        key: s.id,
        name: `${verb} ${who}`,
        // Module step labels like "Next level" are system words; show them only when they say something.
        when: s.decidedAt ? <DateTimeText value={s.decidedAt} timeZone={timeZone} format="relative" /> : /level|^step\b/i.test(s.label) ? undefined : s.label,
        state,
      };
    }),
  ];
}

function DetailLoading() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading request">
      <div className="flex items-center gap-3">
        <span className="kw-bar size-10 rounded-full" />
        <div className="flex-1 space-y-2">
          <span className="kw-bar block w-3/4" style={{ height: "1.125rem" }} />
          <span className="kw-bar block w-1/3" />
        </div>
      </div>
      <div className="flex gap-1.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className="kw-bar h-14 w-11 rounded-[10px]" />
        ))}
      </div>
      {[0, 1, 2].map((i) => (
        <span key={i} className="kw-bar block w-2/3" />
      ))}
    </div>
  );
}

const DECLINE_REASONS = ["Dates clash with a release", "Not enough notice", "Please split the request", "Too many people away"];

/** Sentence for the request in the decision pane ("Leah Fischer asked for 5 days of annual leave"). */
function headline(detail: Detail, mine: boolean): string {
  const r = mine ? { ...detail.request, requesterName: "You" } : detail.request;
  const c = detail.context;
  if (c?.kind === "leave") return `${r.requesterName} asked for ${fmtDays(c.days)} of ${c.leaveTypeName.toLowerCase()}`;
  if (c?.kind === "correction") return `${r.requesterName} asked to fix ${formatDate(c.workDate, "weekday")}`;
  if (r.type === "org.profile_change") return `${r.requesterName} asked to change ${mine ? "your" : "their"} profile`;
  return r.title;
}

/**
 * One request, decided in place (DIRECTION-V3 §9 Decision card, SURFACE-GUIDE §4): who and what as a
 * sentence; the context an approver needs first (the days, balance before → after, teammates away,
 * notice, holidays); the reason; the route of approvals; then Decline (outline, reason chips) and
 * Approve (the pane's one filled button). In the waiting list the decision is handed to the parent,
 * which holds it for the Undo window. Requesters see their receipts (Sent → Seen → Approved).
 */
export function ApprovalDetail({
  requestId,
  timeZone,
  onChanged,
  onDecided,
  onDecide,
  shareSeen,
  onSeenSettings,
}: {
  requestId: string;
  timeZone: string;
  onChanged?: () => void;
  onDecided?: (decision: "approved" | "rejected" | "cancelled") => void;
  /** When given, Approve / Decline go through the parent's Undo window instead of deciding at once. */
  onDecide?: (decision: Decision, comment: string | null, detail: { title: string; requesterName: string }) => void;
  /** The approver's own Seen setting (D2), shown as one honest line above the decision. */
  shareSeen?: boolean;
  onSeenSettings?: () => void;
}) {
  const [comment, setComment] = useState("");
  const [outcome, setOutcome] = useState<string | null>(null);
  const [declining, setDeclining] = useState(false);
  const { run, pending } = useAction();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const approveRef = useRef<HTMLButtonElement>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const query = useQuery({
    queryKey: ["approvals", "detail", requestId],
    queryFn: async (): Promise<Detail> => {
      const r = await getRequestDetailAction({ requestId });
      if (!r.ok) throw new Error(r.error.message);
      return r.data;
    },
  });
  const detail = query.data ?? null;
  const load = async () => {
    await query.refetch();
  };

  const decide = async (decision: Decision) => {
    if (pending || !detail) return;
    const r = detail.request;
    if (decision === "rejected" && !comment.trim()) {
      setDeclining(true);
      requestAnimationFrame(() => commentRef.current?.focus());
      return;
    }
    if (onDecide) {
      onDecide(decision, comment.trim() || null, { title: r.title, requesterName: r.requesterName });
      return;
    }
    const ok = await run(() => decideApprovalAction({ requestId: r.id, decision, comment: comment || null }), { success: decision === "approved" ? "Request approved" : "Request declined" });
    if (ok) {
      setOutcome(decision === "approved" ? `Approved. ${first(r.requesterName)} has been told${detail.isLastStep ? "" : ", and the next step is notified"}.` : `Declined. ${first(r.requesterName)} sees your reason.`);
      onChanged?.();
      onDecided?.(decision);
      await load();
      headingRef.current?.focus();
    }
  };

  const canDecide = Boolean(detail?.canDecide);
  // KEY-01: A and D only MOVE to the decision; nothing is decided until the person presses the button.
  const focusEl = (el: HTMLElement | null) => {
    if (!el) return false;
    el.focus();
    el.scrollIntoView({ block: "nearest" });
    return document.activeElement === el;
  };
  useShortcutHandler("approvals.approve", () => focusEl(approveRef.current), canDecide && !pending);
  useShortcutHandler(
    "approvals.reject",
    () => {
      setDeclining(true);
      requestAnimationFrame(() => focusEl(commentRef.current));
      return true;
    },
    canDecide && !pending,
  );
  useMobileNode(canDecide ? { label: "Approve", icon: Check, when: ["approvals"], disabled: pending, onSelect: () => void decide("approved") } : null);

  if (query.isError) return <ErrorState compact title="Couldn’t load this request" description={`${query.error.message} The rest of your list still works.`} onRetry={load} />;
  if (!detail) return <DetailLoading />;

  const { request: r } = detail;
  const isRequester = detail.isRequester;
  const decided = r.status === "approved" || r.status === "rejected";
  const lastDecision = [...detail.steps].reverse().find((s) => s.status === "approved" || s.status === "rejected");
  const receipts: Receipt[] = [{ state: "sent", label: <>Sent · <DateTimeText value={r.createdAt} timeZone={timeZone} /></> }];
  for (const s of detail.seen) receipts.push({ state: "seen", label: <>Seen by {s.name} · <DateTimeText value={s.at} timeZone={timeZone} /></> });
  if (decided && lastDecision?.decidedByName)
    receipts.push({ state: r.status === "approved" ? "approved" : "declined", label: <>{r.status === "approved" ? "Approved" : "Declined"} by {lastDecision.decidedByName} · <DateTimeText value={lastDecision.decidedAt} timeZone={timeZone} /></> });
  const nextApprover = detail.steps.find((s) => s.stepIndex === r.currentStep)?.approvers[0]?.name;

  return (
    <article className="space-y-6" aria-labelledby="approval-title">
      <header className="flex gap-3.5">
        <UserAvatar name={r.requesterName} src={r.requesterPhotoUrl} size="md" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
            <h2 id="approval-title" ref={headingRef} tabIndex={-1} className="text-section text-ink outline-none [text-wrap:balance]">
              {headline(detail, isRequester)}
            </h2>
            {r.status === "pending" ? (
              <StatusBadge tone="wait">Waiting</StatusBadge>
            ) : (
              <StatusBadge status={r.status === "rejected" ? "declined" : r.status} />
            )}
          </div>
          <p className="text-meta text-ink-2">
            {r.typeLabel} · sent <DateTimeText value={r.createdAt} timeZone={timeZone} format="relative" /> (<DateTimeText value={r.createdAt} timeZone={timeZone} showZone />)
          </p>
        </div>
      </header>

      {!detail.context && r.summary && <p className="text-body text-ink">{r.summary.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (d) => formatDate(d, "weekday"))}</p>}
      <ContextBlock context={detail.context} requesterName={r.requesterName} />
      <Payload type={r.type} data={r.data} hide={Boolean(detail.context)} />

      {r.href && r.href !== "/approvals" && (
        <Link href={r.href} className="inline-flex min-h-11 items-center gap-1.5 rounded-[var(--r-control)] text-ui font-semibold text-action-ink underline-offset-[0.2em] fine:min-h-8 fine:hover:underline">
          Open the request page <ArrowRight aria-hidden className="size-4" />
        </Link>
      )}

      {isRequester && (
        <section aria-label="Where your request is" className="space-y-2 rounded-[var(--r-tile)] bg-raised px-4 py-3.5">
          <ReceiptTrail receipts={receipts} />
          {detail.seen.length > 0 && <p className="text-meta text-ink-2">Seen means {first(detail.seen[detail.seen.length - 1]!.name)} opened your request. The portal does not track anything else.</p>}
          {r.status === "pending" && nextApprover && <p className="text-meta text-ink-2">Waiting for {nextApprover}. You get a notification when they decide.</p>}
        </section>
      )}

      <section aria-labelledby="route-title" className="space-y-3">
        <h3 id="route-title" className="flex items-center gap-2 text-meta font-semibold text-ink-2">
          <Route aria-hidden className="size-4" /> Who decides
        </h3>
        <RouteLine stations={stepStations(detail, timeZone)} orientation="vertical" label="Approval steps" />
        {detail.steps.filter((s) => s.comment).map((s) => (
          <Quote key={s.id} who={s.decidedByName ?? s.label}>
            {s.comment}
          </Quote>
        ))}
      </section>

      {outcome && (
        <p className="flex items-center gap-2 rounded-[var(--r-tile)] bg-raised px-4 py-3 text-body text-ink" role="status">
          {outcome.startsWith("Approved") ? <CircleCheck aria-hidden className="size-5 shrink-0 text-ok-solid" /> : <CircleX aria-hidden className="size-5 shrink-0 text-bad-solid" />}
          {outcome}
        </p>
      )}

      {detail.canDecide && (
        <section className="space-y-4 border-t border-line pt-5" aria-label="Your decision">
          {detail.viaDelegationForName && (
            <p className="flex items-start gap-2 text-meta text-ink-2">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-wait-solid" />
              You are deciding for {detail.viaDelegationForName}. Both names go on the record.
            </p>
          )}
          <p className="text-body text-ink-2">
            {detail.isLastStep ? `You are the last step. ${first(r.requesterName)} hears your answer at once.` : "After you, it goes to the next step."}
          </p>
          {(declining || comment) && (
            <div className="grid gap-2">
              <label htmlFor="decision-comment" className="text-label text-ink">
                Reason for declining <span className="font-normal text-ink-2">· {first(r.requesterName)} reads this</span>
              </label>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Common reasons">
                {DECLINE_REASONS.map((reason) => (
                  <button
                    key={reason}
                    type="button"
                    onClick={() => {
                      setComment(reason + ".");
                      commentRef.current?.focus();
                    }}
                    className="kw-press inline-flex min-h-8 items-center rounded-full border border-line-strong bg-surface px-3 text-ui text-ink-2 coarse:min-h-11 fine:hover:bg-raised fine:hover:text-ink"
                  >
                    {reason}
                  </button>
                ))}
              </div>
              <Textarea ref={commentRef} id="decision-comment" value={comment} onChange={(e) => setComment(e.target.value)} rows={3} placeholder="A short, kind reason." aria-describedby="decline-help" />
              <p id="decline-help" className="text-meta text-ink-2">
                Pick a reason or write your own. A comment is optional when you approve.
              </p>
            </div>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
            <Button variant="danger" size="lg" className="sm:h-10 sm:text-ui" onClick={() => decide("rejected")} disabled={pending}>
              <X data-icon="inline-start" />
              {declining && comment.trim() ? "Decline with reason" : "Decline"}
            </Button>
            <Button ref={approveRef} variant="primary" size="lg" className="sm:h-10 sm:text-ui" onClick={() => decide("approved")} aria-disabled={pending || undefined}>
              {pending ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" />}
              Approve
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-meta text-ink-2">
            <span className="inline-flex items-center gap-1.5">
              {shareSeen === false ? <EyeOff aria-hidden className="size-4" /> : <Eye aria-hidden className="size-4" />}
              {shareSeen === false ? "Seen receipts are off for you." : `${first(r.requesterName)} sees that you opened this.`}
              {onSeenSettings && (
                <button type="button" onClick={onSeenSettings} className="rounded-[4px] font-semibold text-action-ink underline-offset-[0.2em] fine:hover:underline">
                  Change
                </button>
              )}
            </span>
            <span className="hidden items-center gap-x-4 fine:inline-flex">
              <DecisionKeyHint id="approvals.reject" text="Decline" />
              <DecisionKeyHint id="approvals.approve" text="Approve" />
            </span>
          </div>
          {onDecide && <p className="sr-only">After you decide you have 8 seconds to undo.</p>}
        </section>
      )}
      {detail.canCancel && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
          <p className="text-meta text-ink-2">Changed your mind? Cancelling tells the approver at once.</p>
          <Button
            variant="outline"
            disabled={pending}
            onClick={async () => {
              const ok = await run(() => cancelApprovalAction({ requestId: r.id }), { success: "Request cancelled" });
              if (ok) {
                setOutcome("Cancelled. Nothing more happens with this request.");
                onChanged?.();
                onDecided?.("cancelled");
                await load();
                headingRef.current?.focus();
              }
            }}
          >
            Cancel my request
          </Button>
        </div>
      )}
      {decided && r.status === "approved" && isRequester && (
        <p className="flex items-center gap-2 text-meta text-ink-2">
          <PartyPopper aria-hidden className="size-4 text-a-gold" /> All done. Nothing else to do.
        </p>
      )}
    </article>
  );
}

/** "A · Approve": the person's own key for a decision shortcut, on keyboard devices only. */
function DecisionKeyHint({ id, text }: { id: string; text: string }) {
  const bindings = useShortcutBindings(id, { forHints: true });
  if (bindings.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-1.5">
      <ShortcutKeys bindings={bindings} max={1} />
      <span>{text}</span>
    </span>
  );
}
