"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCheck, ChevronLeft, ChevronRight } from "lucide-react";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { UserAvatar } from "@/components/shell/user-avatar";
import { DateTimeText } from "@/components/shell/date-time-text";
import { ErrorState } from "@/components/shell/error-state";
import { cn } from "@/lib/utils";
import { commentOnEodReport, resolveEodBlocker, reviewEodReport } from "../actions";
import { EodForm, type FormLine } from "./eod-form";

/** Resolve an open blocker, with an optional note, from an anchored popover. */
export function ResolveBlockerButton({ itemId, label = "Resolve", size = "sm" }: { itemId: string; label?: string; size?: "xs" | "sm" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = () =>
    start(async () => {
      setError(null);
      const res = await resolveEodBlocker({ itemId, note: note || undefined });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      toast.success("Blocker resolved");
      setOpen(false);
      setNote("");
      router.refresh();
    });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size={size}>
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="space-y-2"
        >
          <Label htmlFor={`note-${itemId}`} className="text-ui text-ink">
            How was it resolved? <span className="font-normal text-ink-muted">· optional</span>
          </Label>
          <Textarea id={`note-${itemId}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="Credentials shared in 1Password" autoFocus />
          {error && <ErrorState inline title="Couldn’t resolve" description={error} onRetry={submit} />}
          <Button type="submit" size="sm" variant="outline" aria-disabled={pending || undefined} className="w-full">
            {pending && <Spinner />} Mark resolved
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** The reviewer's node: marks the report read; the confirmation line lands in the masthead on refresh. */
export function ReviewButton({ reportId, employeeName }: { reportId: string; employeeName: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const review = () =>
    start(async () => {
      setError(null);
      const res = await reviewEodReport({ id: reportId });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      toast.success(`Marked ${employeeName.split(" ")[0]}’s report as reviewed`);
      router.refresh();
    });
  useMobileNode({ label: "Mark reviewed", icon: CheckCheck, when: ["eod"], disabled: pending, onSelect: review });
  return (
    <span className="hidden flex-col items-end gap-1 md:inline-flex">
      <Button variant="node" aria-disabled={pending || undefined} onClick={() => !pending && review()}>
        {pending && <Spinner />} Mark reviewed
      </Button>
      {error && <ErrorState inline title="Couldn’t mark it" description={error} onRetry={review} />}
    </span>
  );
}

export interface CommentView {
  id: string;
  body: string;
  authorName: string;
  authorImage: string | null;
  createdAt: Date;
}

/** Comments as a thread on hairlines; the composer keeps the text on failure. */
export function ReportComments({ reportId, comments, canComment, timeZone, primary }: { reportId: string; comments: CommentView[]; canComment: boolean; timeZone: string; primary?: boolean }) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const post = () => {
    if (pending || !body.trim()) return;
    start(async () => {
      setError(null);
      const res = await commentOnEodReport({ reportId, body });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setBody("");
      textareaRef.current?.focus();
      router.refresh();
    });
  };
  return (
    <div className="relative space-y-4">
      {comments.length === 0 ? (
        <p className="text-body text-ink-muted">{canComment ? "No comments yet. Ask a question or say thanks; they’ll be notified." : "No comments on this report."}</p>
      ) : (
        <ol className="ledger">
          {comments.map((c) => (
            <li key={c.id} className="flex gap-3 py-3">
              <UserAvatar name={c.authorName} src={c.authorImage} size="xs" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-body font-medium text-ink">{c.authorName}</span>
                  <DateTimeText value={c.createdAt} timeZone={timeZone} format="relative" className="text-cell text-ink-muted" />
                </div>
                <p className="mt-1 text-body whitespace-pre-wrap text-ink">{c.body}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
      {canComment && (
        <form
          className={cn("space-y-2", comments.length > 0 && "border-t border-line pt-4")}
          onSubmit={(e) => {
            e.preventDefault();
            post();
          }}
        >
          <Label htmlFor="eod-comment" className="sr-only">
            Add a comment
          </Label>
          <Textarea
            ref={textareaRef}
            id="eod-comment"
            rows={3}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={4000}
            placeholder="Reply"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                post();
              }
            }}
          />
          {error && <ErrorState inline title="Couldn’t post" description={`${error} · your reply is kept here`} onRetry={post} />}
          <div className="flex justify-end">
            <Button type="submit" size="sm" variant={primary ? "node" : "outline"} aria-disabled={pending || !body.trim() || undefined}>
              {pending && <Spinner />} Reply
              <Kbd className="ml-1 hidden fine:inline-flex">⌘↵</Kbd>
            </Button>
          </div>
        </form>
      )}
      {pending && <span className="kw-saving" aria-hidden />}
    </div>
  );
}

/** Read view ↔ edit form toggle for a submitted (not yet reviewed) report. */
export function EditSubmittedReport({
  workDate,
  lines,
  minutes,
  attendanceMinutes,
  notes,
  children,
}: {
  workDate: string;
  lines: FormLine[];
  minutes: number | null;
  attendanceMinutes: number | null;
  notes: string | null;
  children: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  // Focus follows the swap (WCAG 2.4.3): into the form when editing starts, back to
  // "Edit report" when it is cancelled, never to <body>.
  const formWrap = useRef<HTMLDivElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    if (editing) formWrap.current?.querySelector<HTMLElement>("textarea, input:not([type=hidden]), select, button")?.focus();
    else editButton.current?.focus();
  }, [editing]);
  if (editing) {
    return (
      <div ref={formWrap}>
        <EodForm
          workDate={workDate}
          initialLines={lines}
          initialMinutes={minutes}
          attendanceMinutes={attendanceMinutes}
          initialNotes={notes}
          status="submitted"
          onCancel={() => {
            moved.current = true;
            setEditing(false);
          }}
        />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          ref={editButton}
          variant="outline"
          onClick={() => {
            moved.current = true;
            setEditing(true);
          }}
        >
          Edit report
        </Button>
        <p className="text-cell text-ink-muted">You can change it until your lead reads it.</p>
      </div>
    </div>
  );
}

function fmtDay(d: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
}

/** Pick which work date to write (today + the last 7 days). */
export function DateSwitcher({ value, dates, current }: { value: string; dates: string[]; current: string }) {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <Select value={value} onValueChange={(v) => router.push(v === current ? pathname : `${pathname}?date=${v}`)}>
      <SelectTrigger aria-label="Report date" className="min-w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {dates.map((d) => (
          <SelectItem key={d} value={d}>
            {d === current ? `${fmtDay(d)} · current` : fmtDay(d)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Date + team filter for the team review page: previous · date · next, Today, team. */
export function TeamDayControls({ date, today, teamId, teams }: { date: string; today: string; teamId?: string; teams: { id: string; name: string }[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const go = (d: string, t?: string) => {
    const p = new URLSearchParams();
    if (d !== today) p.set("date", d);
    if (t) p.set("team", t);
    const qs = p.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  };
  const shift = (days: number) => {
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon" onClick={() => go(shift(-1), teamId)} aria-label="Previous day">
          <ChevronLeft aria-hidden />
        </Button>
        <Label htmlFor="team-day-date" className="sr-only">
          Date
        </Label>
        <Input id="team-day-date" type="date" value={date} max={today} onChange={(e) => e.target.value && go(e.target.value, teamId)} className="tabular w-40" />
        <Button variant="outline" size="icon" onClick={() => go(shift(1), teamId)} aria-disabled={date >= today || undefined} aria-label="Next day">
          <ChevronRight aria-hidden />
        </Button>
        {date !== today && (
          <Button variant="outline" size="sm" onClick={() => go(today, teamId)}>
            Today
          </Button>
        )}
      </div>
      {teams.length > 0 && (
        <Select value={teamId ?? "all"} onValueChange={(v) => go(date, v === "all" ? undefined : v)}>
          <SelectTrigger aria-label="Team" className="min-w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Everyone I review</SelectItem>
            {teams.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}
