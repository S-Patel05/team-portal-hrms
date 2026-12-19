"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, CalendarPlus, CircleAlert, CircleCheck, Info, Paperclip, TriangleAlert, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ReceiptTrail } from "@/components/shell/receipt-trail";
import { UnitBlocks } from "@/components/shell/unit-blocks";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { useFinePointer } from "@/components/shell/use-media";
import { cn } from "@/lib/utils";
import { addDaysToDate, isoWeekday } from "@/platform/time";
import { cancelLeaveAction, leavePickerMonthAction, previewLeaveAction, requestLeaveAction } from "../actions";
import type { LeavePreview } from "../service";
import type { PickerMonth } from "../picker";
import type { DayPortion } from "../schema";
import { formatDayNumber, formatUnits } from "../lib/units";
import { formatIsoDate, leaveTypeColorClass } from "./leave-ui";
import { RangeCalendar } from "./range-calendar";

export interface RequestableType {
  id: string;
  code?: string;
  name: string;
  color: string;
  paid: boolean;
  description: string | null;
  halfDayAllowed: boolean;
  unlimited: boolean;
  minNoticeDays: number;
  requiresAttachment: boolean;
  /** Units (half days) left now. */
  available: number;
  /** Units the balance counts against ("of 14"); 0 when unknown. */
  total?: number;
}

type Step = "type" | "dates" | "check" | "sent";
const STEP_NAMES: Record<Exclude<Step, "sent">, string> = { type: "Type", dates: "Dates", check: "Check and send" };
const STEP_NO: Record<Exclude<Step, "sent">, number> = { type: 1, dates: 2, check: 3 };

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex h-10 w-full rounded-[12px] border border-line bg-surface p-1 coarse:h-11">
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "flex-1 rounded-[8px] px-2 text-ui font-semibold outline-none transition-colors duration-(--dur-hover) ease-out focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus",
            value === v ? "bg-action-tint text-action-tint-ink" : "text-ink-2 fine:hover:bg-raised fine:hover:text-ink",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** The next working day after `today` (weekends and holidays skipped), for the calendar's first view. */
function nextWorkingDay(today: string, workWeek: number[], holidays: Set<string>) {
  let d = addDaysToDate(today, 1);
  for (let i = 0; i < 14 && (!workWeek.includes(isoWeekday(d)) || holidays.has(d)); i++) d = addDaysToDate(d, 1);
  return d;
}

function shortDay(iso: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}

/**
 * Request leave (LEAVE-03, SURFACE-GUIDE §9) as named steps in one sheet: 1 Type (radio cards with the
 * balance you can count) → 2 Dates (a calendar that shows days off, holidays and teammates already away,
 * plus typed First day / Last day that read back in full, half days, and the live sum in sentences) →
 * 3 Check and send (the same range, reason, document; "Nothing is sent until you press the button.") →
 * Sent (the receipt trail and "Cancel this request · your days come back at once"). Working days are
 * counted on the server with the work week and the person's holidays as the form changes; the server
 * re-checks on submit. The team note is for information only and never blocks a request.
 */
export function RequestLeaveDialog({
  types,
  defaultOpen = false,
  trigger,
  nodeOnPhone = true,
  today,
  initialMonths = [],
}: {
  types: RequestableType[];
  defaultOpen?: boolean;
  trigger?: React.ReactNode;
  nodeOnPhone?: boolean;
  /** The viewer's today (YYYY-MM-DD, their zone). */
  today?: string;
  /** Months preloaded on the server so the calendar opens without a wait. */
  initialMonths?: PickerMonth[];
}) {
  const router = useRouter();
  const formId = useId();
  const fine = useFinePointer();
  const todayIso = today ?? new Date().toISOString().slice(0, 10);
  const [open, setOpen] = useState(defaultOpen);
  const [step, setStep] = useState<Step>("type");
  const preferred = useMemo(() => {
    // The planned-leave type with the most days left (sick leave is never the default: nobody plans it).
    const limited = types.filter((t) => !t.unlimited && t.paid && !/sick/i.test(t.code ?? t.name));
    return (limited.length ? limited.reduce((a, b) => (b.available > a.available ? b : a)) : types[0])?.id ?? "";
  }, [types]);
  const [leaveTypeId, setLeaveTypeId] = useState(preferred);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [singlePortion, setSinglePortion] = useState<DayPortion>("full");
  const [startHalf, setStartHalf] = useState(false);
  const [endHalf, setEndHalf] = useState(false);
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [result, setResult] = useState<{ key: string; preview: LeavePreview | null; error: string | null } | null>(null);
  const [submitting, startSubmit] = useTransition();
  const [cancelling, startCancel] = useTransition();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ id: string; units: number; after: number | null; typeName: string; range: string; cancelled: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Calendar months: preloaded ones, then fetched on demand (cached for the life of the sheet).
  const [months, setMonths] = useState<Record<string, PickerMonth>>(() => Object.fromEntries(initialMonths.map((m) => [m.month, m])));
  const [loadingMonth, setLoadingMonth] = useState<string | null>(null);
  const firstMonth = initialMonths[0];
  const [viewMonth, setViewMonth] = useState(() => {
    if (!firstMonth) return todayIso.slice(0, 7);
    const hol = new Set(initialMonths.flatMap((m) => m.holidays.map((h) => h.date)));
    return nextWorkingDay(todayIso, firstMonth.workWeek, hol).slice(0, 7);
  });
  const ensureMonth = useCallback(
    async (m: string) => {
      if (months[m]) return;
      setLoadingMonth(m);
      const r = await leavePickerMonthAction({ month: m });
      setLoadingMonth((x) => (x === m ? null : x));
      if (r.ok) setMonths((prev) => ({ ...prev, [m]: r.data }));
    },
    [months],
  );

  const showMonth = (m: string) => {
    setViewMonth(m);
    void ensureMonth(m);
  };

  useMobileNode(nodeOnPhone ? { label: "Request leave", icon: CalendarPlus, when: ["leave"], onSelect: () => setOpen(true) } : null);

  const type = types.find((t) => t.id === leaveTypeId);
  const single = !!startDate && (!endDate || endDate === startDate);
  const effectiveEnd = endDate || startDate;
  const startPortion: DayPortion = single ? singlePortion : startHalf ? "second_half" : "full";
  const endPortion: DayPortion = single ? singlePortion : endHalf ? "first_half" : "full";

  const input = useMemo(() => ({ leaveTypeId, startDate, endDate: effectiveEnd, startPortion, endPortion, reason: null }), [leaveTypeId, startDate, effectiveEnd, startPortion, endPortion]);

  // The preview is keyed by the inputs it was computed for, so stale results are never shown.
  const previewKey = open && leaveTypeId && startDate ? JSON.stringify(input) : null;
  useEffect(() => {
    if (!previewKey) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      const res = await previewLeaveAction(input);
      if (cancelled) return;
      setResult(res.ok ? { key: previewKey, preview: res.data, error: null } : { key: previewKey, preview: null, error: res.error.message });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [previewKey, input]);
  const current = result && previewKey && result.key === previewKey ? result : null;
  const previewing = !!previewKey && !current;
  const preview = previewKey ? (current?.preview ?? (previewing ? (result?.preview ?? null) : null)) : null;
  const previewError = current?.error ?? null;

  const reset = () => {
    setStep("type");
    setLeaveTypeId(preferred);
    setStartDate("");
    setEndDate("");
    setSinglePortion("full");
    setStartHalf(false);
    setEndHalf(false);
    setReason("");
    setFile(null);
    setFileError(null);
    setResult(null);
    setSubmitError(null);
    setSent(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  const go = (s: Step) => {
    setStep(s);
    requestAnimationFrame(() => headingRef.current?.focus());
  };

  const errors = preview?.checks.filter((c) => c.level === "error") ?? [];
  const warnings = preview?.checks.filter((c) => c.level === "warning") ?? [];
  const attachmentMissing = !!preview?.attachmentRequired && !file;
  const datesReady = !!preview?.ok && !previewing;
  const canSubmit = datesReady && !attachmentMissing && !submitting;

  // Calendar taps: first day, then last day; a third tap starts again.
  const pick = (date: string) => {
    if (!startDate || (endDate && endDate !== startDate) || date < startDate) {
      setStartDate(date);
      setEndDate("");
    } else {
      setEndDate(date);
    }
  };

  // Teammates away on the chosen working days (for information only).
  const overlap = useMemo(() => {
    if (!startDate) return [];
    const people = new Map<string, { name: string; dates: string[]; pending: boolean }>();
    for (let d = startDate; d <= effectiveEnd; d = addDaysToDate(d, 1)) {
      const m = months[d.slice(0, 7)];
      for (const a of m?.away[d] ?? []) {
        const p = people.get(a.id) ?? { name: a.name, dates: [], pending: a.status === "pending" };
        p.dates.push(d);
        people.set(a.id, p);
      }
    }
    return [...people.values()];
  }, [startDate, effectiveEnd, months]);
  const overlapSentence = overlap.length
    ? overlap
        .slice(0, 3)
        .map((p) => `${p.name.split(" ")[0]} is ${p.pending ? "asking to be out" : "out"} ${p.dates.length === 1 ? shortDay(p.dates[0]!) : `${shortDay(p.dates[0]!)} – ${shortDay(p.dates[p.dates.length - 1]!)}`}`)
        .join(". ") + (overlap.length > 3 ? `. ${overlap.length - 3} more teammates are away.` : ".")
    : null;

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canSubmit || !preview) return;
    setSubmitError(null);
    const fd = new FormData();
    fd.set("leaveTypeId", leaveTypeId);
    fd.set("startDate", startDate);
    fd.set("endDate", effectiveEnd);
    fd.set("startPortion", startPortion);
    fd.set("endPortion", endPortion);
    if (reason.trim()) fd.set("reason", reason.trim());
    if (file) fd.set("attachment", file);
    const units = preview.units;
    const after = preview.unlimited ? null : preview.balanceAfter;
    startSubmit(async () => {
      const res = await requestLeaveAction(fd);
      if (!res.ok) {
        setSubmitError(res.error.message);
        return;
      }
      setSent({ id: res.data.id, units, after, typeName: type?.name ?? "Leave", range: rangeWords, cancelled: false });
      go("sent");
      toast.success("Leave request sent", { description: `${formatUnits(units)} · your approver has been told.` });
      router.refresh();
    });
  };

  const cancelSent = () => {
    if (!sent) return;
    startCancel(async () => {
      const r = await cancelLeaveAction({ requestId: sent.id, reason: null });
      if (!r.ok) {
        toast.error(r.error.message);
        return;
      }
      setSent({ ...sent, cancelled: true });
      toast.success("Request cancelled", { description: "Your days are back in your balance." });
      router.refresh();
    });
  };

  const rangeWords = startDate
    ? single
      ? `${formatIsoDate(startDate, "long")}${singlePortion === "first_half" ? ", morning only" : singlePortion === "second_half" ? ", afternoon only" : ""}`
      : `${formatIsoDate(startDate, "long")} to ${formatIsoDate(effectiveEnd, "long")}`
    : "";

  // The live sum, as a list of plain sentences (DIRECTION-V3 §9 "Dates").
  const sumLines = (() => {
    if (!startDate) return null;
    if (previewError) return [{ tone: "bad" as const, text: previewError }];
    if (!preview) return [{ tone: "muted" as const, text: "Counting working days…" }];
    const lines: { tone: "ink" | "muted" | "bad" | "wait"; text: string; strong?: boolean }[] = [];
    lines.push({ tone: "ink", strong: true, text: `${formatUnits(preview.units).replace(/^(\S+) /, "$1 working ")}` });
    const weekends = preview.excluded.filter((x) => x.reason === "weekend").length;
    for (const h of preview.excluded.filter((x) => x.reason === "holiday").slice(0, 3)) lines.push({ tone: "muted", text: `${shortDay(h.date)} is ${h.name ?? "a holiday"}, so it is not counted.` });
    if (weekends) lines.push({ tone: "muted", text: `${weekends} ${weekends === 1 ? "day off" : "days off"} in between ${weekends === 1 ? "is" : "are"} not counted.` });
    if (!preview.unlimited && preview.balanceAfter !== null) {
      const total = type?.total ?? 0;
      const after = preview.balanceAfter;
      lines.push(
        after < 0
          ? { tone: "wait", text: `This is ${formatUnits(-after)} more than you have left. Your approver can still decide.` }
          : { tone: "ink", text: `You will have ${formatDayNumber(after)}${total ? ` of ${formatDayNumber(total)}` : ""} ${after === 2 ? "day" : "days"} of ${type?.name.toLowerCase() ?? "leave"} left.` },
      );
    }
    if (preview.unlimited) lines.push({ tone: "muted", text: "This type has no balance limit." });
    return lines;
  })();

  const checks = (
    <>
      {[...errors, ...warnings].map((c, i) => (
        <p key={i} className={cn("flex items-start gap-1.5 text-ui font-medium", c.level === "error" ? "text-bad-ink" : "text-wait-ink")}>
          {c.level === "error" ? <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" /> : <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />}
          {c.message}
        </p>
      ))}
    </>
  );

  const disabledReason =
    step === "dates" ? (!startDate ? "Pick a first day to continue." : previewing ? "Counting working days…" : errors.length ? "Fix the problem above to continue." : previewError ? "Change the dates to continue." : null) : step === "check" ? (attachmentMissing ? "Attach a document to continue." : null) : null;

  const typeStep = (
    <fieldset className="space-y-3">
      <legend className="sr-only">Type of leave</legend>
      {types.map((t) => {
        const checked = t.id === leaveTypeId;
        const facts = [t.minNoticeDays > 0 ? `${t.minNoticeDays} days’ notice` : null, t.halfDayAllowed ? "Half days allowed" : "Full days only", !t.paid ? "Unpaid" : null].filter(Boolean).join(" · ");
        return (
          <label
            key={t.id}
            className={cn(
              "flex cursor-pointer gap-3 rounded-[var(--r-tile)] border bg-surface p-4 transition-colors duration-(--dur-hover) ease-out has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus",
              checked ? "border-action bg-[color-mix(in_oklab,var(--action-tint)_55%,var(--surface))]" : "border-line fine:hover:border-line-strong",
            )}
          >
            <input type="radio" name={`${formId}-type`} value={t.id} checked={checked} onChange={() => setLeaveTypeId(t.id)} className="mt-1 size-5 shrink-0 accent-[var(--action)]" />
            <span className="min-w-0 flex-1">
              {t.unlimited || !t.total ? (
                <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-ui">
                  <span className="font-semibold text-ink">{t.name}</span>
                  <span className="font-semibold text-ink-2">{t.unlimited ? "No limit" : `${formatDayNumber(Math.max(t.available, 0))} days left`}</span>
                </span>
              ) : (
                <UnitBlocks label={t.name} left={Math.max(t.available, 0) / 2} total={t.total / 2} colorClass={leaveTypeColorClass(t.code, t.paid)} />
              )}
              {(t.description || facts) && <span className="mt-1.5 block text-meta text-ink-2">{[facts, t.description].filter(Boolean).join(". ")}</span>}
            </span>
          </label>
        );
      })}
    </fieldset>
  );

  const datesStep = (
    <div className="space-y-5">
      <p className="text-body text-ink">Tap your first day, then your last day.</p>
      <RangeCalendar
        month={viewMonth}
        data={months[viewMonth] ?? null}
        loading={loadingMonth === viewMonth || !months[viewMonth]}
        onMonthChange={showMonth}
        start={startDate}
        end={endDate}
        today={todayIso}
        onPick={pick}
      />

      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${formId}-start`}>First day</Label>
          <Input
            id={`${formId}-start`}
            type="date"
            required
            value={startDate}
            aria-describedby={`${formId}-start-read`}
            onChange={(e) => {
              const v = e.target.value;
              setStartDate(v);
              if (endDate && v > endDate) setEndDate(v);
              if (v) showMonth(v.slice(0, 7));
            }}
            className="tabular"
          />
          <p id={`${formId}-start-read`} className="min-h-5 text-meta text-ink-2">
            {startDate ? formatIsoDate(startDate, "long") : "Not chosen yet"}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${formId}-end`}>Last day</Label>
          <Input id={`${formId}-end`} type="date" value={effectiveEnd} min={startDate || undefined} aria-describedby={`${formId}-end-read`} onChange={(e) => setEndDate(e.target.value)} className="tabular" />
          <p id={`${formId}-end-read`} className="min-h-5 text-meta text-ink-2">
            {effectiveEnd ? formatIsoDate(effectiveEnd, "long") : "The same day, unless you choose another"}
          </p>
        </div>
      </div>

      {startDate && type?.halfDayAllowed && (
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
          {single ? (
            <div className="space-y-1.5 min-[420px]:col-span-2">
              <p className="text-ui font-semibold text-ink">How much of {shortDay(startDate)}?</p>
              <Segmented
                label={`How much of ${shortDay(startDate)}`}
                value={singlePortion}
                onChange={setSinglePortion}
                options={[
                  ["full", "Full day"],
                  ["first_half", "Morning"],
                  ["second_half", "Afternoon"],
                ]}
              />
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <p className="text-ui font-semibold text-ink">First day ({shortDay(startDate)})</p>
                <Segmented label="First day" value={startHalf ? "half" : "full"} onChange={(v) => setStartHalf(v === "half")} options={[["full", "Full day"], ["half", "Afternoon only"]]} />
              </div>
              <div className="space-y-1.5">
                <p className="text-ui font-semibold text-ink">Last day ({shortDay(effectiveEnd)})</p>
                <Segmented label="Last day" value={endHalf ? "half" : "full"} onChange={(v) => setEndHalf(v === "half")} options={[["full", "Full day"], ["half", "Morning only"]]} />
              </div>
            </>
          )}
        </div>
      )}

      <section aria-live="polite" aria-label="What this uses" className="relative rounded-[var(--r-tile)] border border-line bg-raised px-4 py-3">
        {previewing && preview && <span className="kw-saving" aria-hidden />}
        {sumLines ? (
          <ul className="space-y-1.5">
            {sumLines.map((l, i) => (
              <li key={i} className={cn("text-body", l.tone === "bad" ? "font-medium text-bad-ink" : l.tone === "wait" ? "font-medium text-wait-ink" : l.tone === "muted" ? "text-ink-2" : "text-ink", "strong" in l && l.strong && "text-[1.125rem] font-semibold")}>
                {l.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body text-ink-2">Pick your first day to see how many working days this uses.</p>
        )}
        {checks}
      </section>

      {overlapSentence && (
        <section aria-label="Your team on these days" className="flex gap-3 rounded-[var(--r-tile)] border border-[color-mix(in_oklab,var(--info-solid)_30%,transparent)] bg-info-bg px-4 py-3">
          <Users aria-hidden className="mt-0.5 size-5 shrink-0 text-info-ink" />
          <div className="min-w-0 text-body">
            <p className="font-semibold text-ink">Your team on these days</p>
            <p className="text-ink-2">{overlapSentence} This is for your information. It does not stop your request.</p>
          </div>
        </section>
      )}
    </div>
  );

  const checkStep = (
    <div className="space-y-5">
      <dl className="divide-y divide-line rounded-[var(--r-tile)] border border-line bg-surface">
        {(
          [
            ["Type", type?.name ?? ""],
            ["Dates", rangeWords],
            ["Working days", preview ? formatUnits(preview.units) : ""],
            ["Left after this", preview && !preview.unlimited && preview.balanceAfter !== null ? type?.total ? `${formatDayNumber(preview.balanceAfter)} of ${formatUnits(type.total)}` : formatUnits(preview.balanceAfter) : "No limit"],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 px-4 py-2.5">
            <dt className="text-ui text-ink-2">{k}</dt>
            <dd className="text-ui font-semibold text-ink tabular">{v}</dd>
          </div>
        ))}
      </dl>
      {checks}
      {overlapSentence && (
        <p className="flex items-start gap-2 text-ui text-ink-2">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-info-ink" />
          {overlapSentence}
        </p>
      )}
      <div className="space-y-1.5">
        <Label htmlFor={`${formId}-reason`}>
          Reason <span className="font-normal text-ink-2">(optional, your approvers see it)</span>
        </Label>
        <Textarea id={`${formId}-reason`} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} placeholder="For example: family wedding in Multan" rows={2} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${formId}-file`}>
          Supporting document <span className="font-normal text-ink-2">({preview?.attachmentRequired ? "needed for a request this long" : "optional"})</span>
        </Label>
        <Input
          ref={fileRef}
          id={`${formId}-file`}
          type="file"
          accept="application/pdf,image/png,image/jpeg,image/webp"
          aria-invalid={attachmentMissing || !!fileError || undefined}
          aria-describedby={`${formId}-file-hint`}
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            if (f && f.size > 10 * 1024 * 1024) {
              setFileError("That file is larger than 10 MB. Choose a smaller one.");
              e.target.value = "";
              setFile(null);
              return;
            }
            setFileError(null);
            setFile(f);
          }}
          className="file:mr-2 file:text-ink"
        />
        {fileError ? (
          <p role="alert" className="flex items-center gap-1.5 text-meta font-medium text-bad-ink">
            <CircleAlert aria-hidden className="size-4 shrink-0" />
            {fileError}
          </p>
        ) : (
          <p id={`${formId}-file-hint`} className="flex items-center gap-1.5 text-meta text-ink-2">
            <Paperclip aria-hidden className="size-3.5 shrink-0" />
            PDF or image, up to 10 MB. Only you, your approvers and leave admins can open it.
          </p>
        )}
      </div>
      <p className="text-ui font-medium text-ink">Nothing is sent until you press the button.</p>
    </div>
  );

  const sentStep = sent && (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        <CircleCheck aria-hidden className={cn("mt-1 size-6 shrink-0", sent.cancelled ? "text-ink-3" : "text-ok-solid")} />
        <div>
          <p className="kw-hero-sentence text-ink">{sent.cancelled ? "Your request is cancelled." : "Your request is on its way."}</p>
          <p className="mt-1 text-body text-ink-2">
            {sent.typeName} · {sent.range} · {formatUnits(sent.units)}
          </p>
        </div>
      </div>
      <ReceiptTrail
        receipts={
          sent.cancelled
            ? [
                { state: "sent", label: "Sent just now" },
                { state: "declined", label: "Cancelled by you. Your days are back." },
              ]
            : [
                { state: "sent", label: "Sent just now" },
                { state: "sent", label: "Waiting for your approver. You will hear as soon as they decide." },
              ]
        }
      />
      {!sent.cancelled && sent.after !== null && (
        <p className="text-body text-ink">
          {type?.total ? `${formatDayNumber(sent.after)} of ${formatUnits(type.total)}` : formatUnits(sent.after)} left · {formatUnits(sent.units)} on hold until your approver decides.
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button variant="outline" asChild>
          <Link href={`/leave/requests/${sent.id}`} onClick={() => setOpen(false)}>
            Open the request
          </Link>
        </Button>
        {!sent.cancelled && (
          <Button variant="ghost" onClick={cancelSent} aria-disabled={cancelling || undefined}>
            {cancelling && <Spinner data-icon="inline-start" />}
            Cancel this request · your days come back at once
          </Button>
        )}
      </div>
    </div>
  );

  const stepName = step === "sent" ? null : STEP_NAMES[step];

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o && (step === "sent" || !startDate)) reset();
        if (!o) setSubmitError(null);
      }}
    >
      {trigger !== null && (
        <span className={cn(open ? "hidden" : nodeOnPhone ? "hidden lg:inline-flex" : "inline-flex")} aria-hidden={open || undefined} onClick={() => setOpen(true)}>
          {trigger ?? (
            <Button variant="primary">
              <CalendarPlus data-icon="inline-start" />
              Request leave
            </Button>
          )}
        </span>
      )}
      <SheetContent
        side="right"
        className="gap-0"
        onKeyDown={(e) => {
          if (step === "check" && e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            submit();
          }
        }}
      >
        <SheetHeader className="border-b border-line pb-4">
          {stepName && (
            <p className="text-meta font-semibold text-ink-2">
              Step {STEP_NO[step as Exclude<Step, "sent">]} of 3 · {stepName}
            </p>
          )}
          <SheetTitle asChild>
            <h2 ref={headingRef} tabIndex={-1} className="outline-none">
              {step === "type" ? "What kind of leave?" : step === "dates" ? "Which days?" : step === "check" ? "Check and send" : "Request sent"}
            </h2>
          </SheetTitle>
          <SheetDescription>{step === "sent" ? "We told your approver. You can follow it on the Leave page." : "Weekends and your holidays are never counted. Your lead, then your manager, decides."}</SheetDescription>
          {stepName && (
            <ol aria-hidden className="mt-2 grid grid-cols-3 gap-1.5">
              {(["type", "dates", "check"] as const).map((s) => (
                <li key={s} className={cn("h-1.5 rounded-full", STEP_NO[s] <= STEP_NO[step as Exclude<Step, "sent">] ? "bg-action" : "bg-line")} />
              ))}
            </ol>
          )}
        </SheetHeader>

        {types.length === 0 ? (
          <p className="px-5 py-6 text-body text-ink-2">No leave types are set up yet. Ask your admin to add them in Settings, Leave.</p>
        ) : (
          <form id={formId} onSubmit={submit} className="flex-1 overflow-y-auto px-5 py-5" noValidate>
            {step === "type" ? typeStep : step === "dates" ? datesStep : step === "check" ? checkStep : sentStep}
          </form>
        )}

        {step !== "sent" && types.length > 0 && (
          <SheetFooter className="flex-col gap-2 border-t border-line">
            {submitError || disabledReason ? (
              <p className={cn("flex items-center gap-1.5 text-meta", submitError ? "font-medium text-bad-ink" : "text-ink-2")} aria-live="polite">
                {submitError && <CircleAlert aria-hidden className="size-4 shrink-0" />}
                {submitError ?? disabledReason}
              </p>
            ) : step === "dates" && preview ? (
              // The sum stays in the thumb zone on phones, where the list above may be scrolled away.
              <p className="text-ui font-semibold text-ink tabular">
                {formatUnits(preview.units)}
                {!preview.unlimited && preview.balanceAfter !== null ? ` · ${formatUnits(preview.balanceAfter)} left after this` : ""}
              </p>
            ) : null}
            <div className="flex items-center justify-between gap-2">
              {step === "type" ? (
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
              ) : (
                <Button type="button" variant="outline" onClick={() => go(step === "check" ? "dates" : "type")}>
                  <ArrowLeft data-icon="inline-start" />
                  Back
                </Button>
              )}
              {step === "type" ? (
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => {
                    void ensureMonth(viewMonth);
                    go("dates");
                  }}
                  aria-disabled={!leaveTypeId || undefined}
                >
                  Choose dates
                  <ArrowRight data-icon="inline-end" />
                </Button>
              ) : step === "dates" ? (
                <Button type="button" variant="primary" onClick={() => datesReady && go("check")} aria-disabled={!datesReady || undefined}>
                  Check request
                  <ArrowRight data-icon="inline-end" />
                </Button>
              ) : (
                <Button type="submit" form={formId} variant="primary" aria-disabled={!canSubmit || undefined} onClick={(e) => !canSubmit && e.preventDefault()}>
                  {submitting && <Spinner data-icon="inline-start" />}
                  {submitting ? "Sending…" : preview ? `Send request · ${formatUnits(preview.units)}` : "Send request"}
                  {fine && !submitting && <Kbd className="ml-1">⌘↵</Kbd>}
                </Button>
              )}
            </div>
          </SheetFooter>
        )}
        {step === "sent" && (
          <SheetFooter className="border-t border-line">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setOpen(false);
                reset();
              }}
            >
              Done
            </Button>
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}
