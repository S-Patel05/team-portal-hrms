"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleAlert, Plus, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { StickyActionBar } from "@/components/shell/sticky-action-bar";
import { cn } from "@/lib/utils";
import { saveEodReport } from "../actions";
import { formatMinutes } from "../timing";
import type { EodKind } from "../validation";
import { KindGlyph, KIND_TITLE } from "./report-view";

export interface FormLine {
  key: string;
  kind: EodKind;
  text: string;
  actionItemId: string | null;
  /** Shown as a hint for prefilled lines. */
  source?: string | null;
}

const COLUMNS: readonly EodKind[] = ["done", "in_progress", "tomorrow"];

const HINT: Record<EodKind, string> = {
  done: "What you finished.",
  in_progress: "What is still open.",
  blocker: "If something is in your way, say so here and your lead sees it tonight.",
  tomorrow: "What you pick up next.",
};

const PLACEHOLDER: Record<EodKind, string> = {
  done: "Shipped the invoice export for Atlas",
  in_progress: "Order tracking API, pagination left",
  blocker: "Waiting on staging credentials from the client",
  tomorrow: "Review Mateo’s checkout designs",
};

const ADD: Record<EodKind, string> = { done: "Add a line", in_progress: "Add a line", blocker: "Add a blocker", tomorrow: "Add a plan" };

/** Provenance (DIRECTION.md §13.3): where a prefilled line came from, as a chip-less Cell line. */
const SOURCE_LABEL: Record<string, string> = {
  completed: "From today’s tasks · finished today",
  in_progress: "From today’s tasks · in progress",
  blocked: "From today’s tasks · blocked",
  due: "From your tasks · due next",
  priority: "From your tasks · high priority",
  plan: "From yesterday’s plan",
};

let seq = 0;
const newKey = () => `l${Date.now().toString(36)}${(seq++).toString(36)}`;

function toHours(m: number | null): string {
  if (m === null || m === undefined) return "";
  const h = m / 60;
  return Number.isInteger(h) ? String(h) : h.toFixed(2).replace(/0$/, "");
}

function clock(d = new Date()) {
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true }).format(d);
}

/**
 * The 60-second composer (EOD-01/02, DIRECTION.md §11.6): one slab holding Done · In
 * progress · Tomorrow as ruled columns of plain lines with their provenance, a blockers group
 * with the sentence that says who sees it, the hours row, and a sticky action bar whose state
 * slot tells the truth ("Draft saved 17:40 · goes to your lead"). Enter adds a line,
 * Backspace on an empty line removes it, ⌘↵ submits. Prefilled lines keep their link to the
 * action item.
 */
export function EodForm({
  workDate,
  initialLines,
  initialMinutes,
  attendanceMinutes,
  initialNotes,
  status,
  onCancel,
}: {
  workDate: string;
  initialLines: FormLine[];
  initialMinutes: number | null;
  attendanceMinutes: number | null;
  initialNotes: string | null;
  status: "new" | "draft" | "submitted";
  onCancel?: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [lines, setLines] = useState<FormLine[]>(initialLines);
  const [hours, setHours] = useState(toHours(initialMinutes ?? attendanceMinutes));
  const [notes, setNotes] = useState(initialNotes ?? "");
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<"draft" | "submit" | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const update = (key: string, text: string) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, text } : l)));
  const remove = (key: string) => {
    setLines((ls) => {
      const i = ls.findIndex((l) => l.key === key);
      const prev = ls[i - 1];
      if (prev && prev.kind === ls[i]?.kind) setFocusKey(prev.key);
      return ls.filter((l) => l.key !== key);
    });
  };
  const add = (kind: EodKind, after?: string) => {
    const line: FormLine = { key: newKey(), kind, text: "", actionItemId: null };
    setLines((ls) => {
      if (!after) return [...ls, line];
      const i = ls.findIndex((l) => l.key === after);
      return [...ls.slice(0, i + 1), line, ...ls.slice(i + 1)];
    });
    setFocusKey(line.key);
  };

  const parsedMinutes = (() => {
    const v = hours.trim().replace(",", ".");
    if (!v) return null;
    const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(v);
    if (m && m[2]) return Number(m[1]) * 60 + Number(m[2]);
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n * 60) : NaN;
  })();

  const save = useCallback(
    (submit: boolean) => {
      if (pending) return;
      if (Number.isNaN(parsedMinutes)) {
        setErrors({ minutesWorked: ["Enter hours like 7.5 or 7:30"] });
        formRef.current?.querySelector<HTMLElement>("#eod-hours")?.focus();
        return;
      }
      setErrors({});
      setFailed(null);
      setBusy(submit ? "submit" : "draft");
      startTransition(async () => {
        const res = await saveEodReport({
          workDate,
          lines: lines.filter((l) => l.text.trim()).map((l) => ({ kind: l.kind, text: l.text.trim(), actionItemId: l.actionItemId })),
          minutesWorked: parsedMinutes,
          notes: notes || null,
          submit,
        });
        setBusy(null);
        if (!res.ok) {
          setErrors(res.error.fieldErrors ?? {});
          setFailed(res.error.message);
          formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
          return;
        }
        if (submit) toast.success(status === "submitted" ? "Report updated" : "Report sent", { description: status === "submitted" ? undefined : `Sent at ${clock()}. Your lead sees it tonight.` });
        else setSavedAt(clock());
        onCancel?.();
        router.refresh();
      });
    },
    [lines, notes, parsedMinutes, workDate, status, router, onCancel, pending],
  );
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });

  // Phones (DIRECTION.md §10): the bar's raised node is Submit EOD on this screen.
  useMobileNode({ label: status === "submitted" ? "Update report" : "Send report", icon: Send, when: ["eod"], disabled: pending, onSelect: () => saveRef.current(true) });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && formRef.current?.contains(document.activeElement)) {
        e.preventDefault();
        saveRef.current(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const lineErr = errors.lines?.[0];
  const count = lines.filter((l) => l.text.trim()).length;

  const group = (kind: EodKind) => {
    const own = lines.filter((l) => l.kind === kind);
    const headingId = `eod-${kind}`;
    return (
      <div role="group" aria-labelledby={headingId} aria-describedby={`${headingId}-hint`} className="min-w-0">
        <h3 id={headingId} className={cn("flex items-center gap-2 text-ui font-semibold", kind === "blocker" && own.length > 0 ? "text-bad" : "text-ink")}>
          <KindGlyph kind={kind} />
          {KIND_TITLE[kind]}
          {own.length > 0 && <span className="tabular rounded-full bg-raised px-1.5 text-meta font-semibold text-ink-2">{own.length}</span>}
        </h3>
        <p id={`${headingId}-hint`} className="mt-1 text-cell text-ink-muted">
          {HINT[kind]}
        </p>
        <ul className="ledger mt-2">
          {own.map((l, idx) => (
            <li key={l.key} className="group/line grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-1 py-0.5">
              <div className="min-w-0">
                <label htmlFor={l.key} className="sr-only">
                  {KIND_TITLE[kind]} line {idx + 1}
                </label>
                <AutoTextarea
                  id={l.key}
                  value={l.text}
                  autoFocus={focusKey === l.key}
                  placeholder={PLACEHOLDER[kind]}
                  onChange={(v) => update(l.key, v)}
                  onEnter={() => add(kind, l.key)}
                  onBackspaceEmpty={() => remove(l.key)}
                />
                {(l.source || l.actionItemId) && <span className="block px-1.5 pb-1 text-cell text-ink-muted">{l.source ? (SOURCE_LABEL[l.source] ?? l.source) : "Linked to a task"}</span>}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => remove(l.key)}
                className="mt-1.5 text-ink-muted fine:opacity-0 fine:group-focus-within/line:opacity-100 fine:group-hover/line:opacity-100 focus-visible:opacity-100"
                aria-label={`Remove “${l.text || "empty line"}”`}
              >
                <X aria-hidden />
              </Button>
            </li>
          ))}
          {own.length === 0 && <li className="py-2 text-cell text-ink-muted">{kind === "blocker" ? "Nothing in the way." : "Nothing yet."}</li>}
        </ul>
        <Button type="button" variant="ghost" size="sm" onClick={() => add(kind)} className="mt-1 -ml-1.5 text-action-ink fine:hover:bg-action-tint fine:hover:text-action-tint-ink">
          <Plus data-icon="inline-start" />
          {ADD[kind]}
        </Button>
      </div>
    );
  };

  const state = failed ? (
    <span className="inline-flex items-center gap-1.5 text-bad">
      <CircleAlert aria-hidden className="size-4" />
      {failed}
    </span>
  ) : lineErr ? (
    <span className="inline-flex items-center gap-1.5 text-bad">
      <CircleAlert aria-hidden className="size-4" />
      {lineErr}
    </span>
  ) : savedAt ? (
    `Draft saved ${savedAt} · goes to your lead when you send it`
  ) : status === "draft" ? (
    "Draft · saved earlier · goes to your lead when you send it"
  ) : status === "submitted" ? (
    "Editing a sent report · your lead sees the new version"
  ) : (
    `${count === 0 ? "Nothing written yet" : `${count} ${count === 1 ? "line" : "lines"}`} · not saved yet`
  );

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault();
        save(true);
      }}
      noValidate
      aria-busy={pending}
    >
      <div className="slab relative overflow-hidden">
        <div className="slab__head pb-3">
          <h2 className="kw-sub text-ink">Your report</h2>
          <span className="tabular text-cell text-ink-muted">
            {count} {count === 1 ? "line" : "lines"}
          </span>
          <span className="ml-auto hidden items-center gap-1 text-micro font-normal text-ink-muted fine:inline-flex" aria-hidden>
            <Kbd>↵</Kbd> adds a line · <Kbd>⌘↵</Kbd> sends
          </span>
        </div>
        <div className="grid grid-cols-1 border-t border-line md:grid-cols-3 md:divide-x md:divide-line">
          {COLUMNS.map((kind) => (
            <div key={kind} className="border-t border-line px-4 py-4 first:border-t-0 md:border-t-0 md:px-5">
              {group(kind)}
            </div>
          ))}
        </div>
        <div className="border-t border-line px-4 py-4 md:px-5">{group("blocker")}</div>
        <div className="grid grid-cols-1 gap-5 border-t border-line px-4 py-4 sm:grid-cols-[13rem_minmax(0,1fr)] md:px-5">
          <div className="space-y-1.5">
            <Label htmlFor="eod-hours" className="text-ui text-ink">
              Hours worked
            </Label>
            <Input
              id="eod-hours"
              inputMode="decimal"
              value={hours}
              onChange={(e) => setHours(e.target.value)}
              placeholder="7.5"
              aria-invalid={!!errors.minutesWorked || undefined}
              aria-describedby="eod-hours-hint"
              className="tabular w-28"
            />
            {errors.minutesWorked ? (
              <p id="eod-hours-hint" role="alert" className="inline-flex items-center gap-1.5 text-cell text-bad">
                <CircleAlert aria-hidden className="size-4" />
                {errors.minutesWorked[0]}
              </p>
            ) : (
              <p id="eod-hours-hint" className="text-cell text-ink-muted">
                {attendanceMinutes !== null ? (
                  <>
                    Clocked {formatMinutes(attendanceMinutes)}
                    {parsedMinutes !== attendanceMinutes && (
                      <>
                        {" · "}
                        <button type="button" className="rounded-xs text-ink underline-offset-[0.2em] decoration-line-strong outline-none focus-visible:ring-2 focus-visible:ring-ring fine:hover:underline" onClick={() => setHours(toHours(attendanceMinutes))}>
                          Use it
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  "Decimal or h:mm, like 7.5 or 7:30"
                )}
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="eod-notes" className="text-ui text-ink">
              Notes for your lead <span className="font-normal text-ink-muted">· optional</span>
            </Label>
            <Textarea id="eod-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={4000} placeholder="Anything else worth knowing" />
          </div>
        </div>
        {pending && <span className="kw-saving" aria-hidden />}
      </div>

      <StickyActionBar state={state}>
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel} aria-disabled={pending || undefined}>
            Cancel
          </Button>
        )}
        {status !== "submitted" && (
          <Button type="button" variant="outline" onClick={() => save(false)} aria-disabled={pending || undefined}>
            {busy === "draft" && <Spinner />} Save draft
          </Button>
        )}
        <Button type="submit" variant="primary" aria-disabled={pending || undefined} className="hidden lg:inline-flex">
          {busy === "submit" && <Spinner />}
          {busy === "submit" ? "Sending…" : status === "submitted" ? "Update report" : "Send report"}
          <Kbd className="ml-1 hidden fine:inline-flex">⌘↵</Kbd>
        </Button>
      </StickyActionBar>
    </form>
  );
}

function AutoTextarea({
  id,
  value,
  placeholder,
  autoFocus,
  onChange,
  onEnter,
  onBackspaceEmpty,
}: {
  id: string;
  value: string;
  placeholder: string;
  autoFocus?: boolean;
  onChange: (v: string) => void;
  onEnter: () => void;
  onBackspaceEmpty: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  return (
    <Textarea
      ref={ref}
      id={id}
      rows={1}
      value={value}
      placeholder={placeholder}
      maxLength={1000}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          onEnter();
        } else if (e.key === "Backspace" && value === "") {
          e.preventDefault();
          onBackspaceEmpty();
        }
      }}
      className="min-h-0 resize-none border-transparent bg-transparent px-1.5 py-1.5 text-body leading-snug shadow-none focus-visible:border-control-line focus-visible:bg-slab-2 dark:bg-transparent"
    />
  );
}
