"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { AlarmClock, BellOff, Check, ChevronDown, CircleAlert, Clock3, MoonStar, MoreHorizontal, NotebookText, Pencil, Repeat, SquareCheck, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/shell/empty-state";
import { AreaTile } from "@/components/shell/area-tile";
import { cn } from "@/lib/utils";
import { todayIn } from "@/platform/time";
import { useShortcutHandler } from "@/platform/shortcuts/context";
import { usePhone } from "@/modules/tasks/components/use-phone";
import { LATER_CHOICES, LATER_LABEL, REPEAT_LABEL, REPEAT_RULES, type LaterChoice, type RepeatRule } from "../constants";
import { createReminderAction, deleteReminderAction, remindLaterAction, restoreAction, setReminderDoneAction, updateReminderAction } from "../actions";
import type { ReminderItem } from "../service";
import { FieldError, FieldLabel, PrivateLine, WhenChip, undoToast, useParsedWhen } from "./shared";

/**
 * Set or change a reminder (ME-04). Two ways in: type it ("Pay rent every month on the 1st at
 * 10am", read back as a chip you confirm), or set the day, time and repeat yourself. Not a <form>,
 * so it can sit inside the to-do and note sheets.
 */
export function ReminderForm({
  timeZone,
  initialTitle,
  initialDate,
  initialTime,
  todoId,
  noteId,
  reminder,
  compact,
  autoFocus,
  onDone,
}: {
  timeZone: string;
  initialTitle?: string;
  initialDate?: string;
  initialTime?: string;
  todoId?: string;
  noteId?: string;
  /** Edit this reminder instead of making a new one. */
  reminder?: ReminderItem;
  compact?: boolean;
  autoFocus?: boolean;
  onDone?: () => void;
}) {
  const uid = useId();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, start] = useTransition();
  const attached = Boolean(todoId || noteId || reminder);
  const [manual, setManual] = useState(attached);
  const [text, setText] = useState("");
  const [title, setTitle] = useState(reminder?.title ?? initialTitle ?? "");
  const [date, setDate] = useState(reminder?.date ?? initialDate ?? todayIn(timeZone));
  const [time, setTime] = useState(reminder?.time ?? initialTime ?? "09:00");
  const [repeat, setRepeat] = useState<RepeatRule>(reminder?.repeat ?? "none");
  const [quiet, setQuiet] = useState(reminder?.respectQuietHours ?? false);
  const [ignore, setIgnore] = useState(false);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const when = useParsedWhen(text, timeZone, !manual && !ignore);

  useShortcutHandler("myspace.quick-add", () => inputRef.current?.focus(), !compact && !reminder);

  const submit = () => {
    if (pending) return;
    start(async () => {
      setFailed(null);
      setErrors({});
      let r;
      if (reminder) {
        r = await updateReminderAction({ id: reminder.id, title, date, time, repeat, respectQuietHours: quiet });
      } else if (manual) {
        r = await createReminderAction({ title, date, time, repeat, respectQuietHours: quiet, todoId: todoId ?? null, noteId: noteId ?? null });
      } else {
        if (!when) {
          setFailed("Add when, like “tomorrow 3pm” or “in 2 hours”, or set the time yourself.");
          return;
        }
        r = await createReminderAction({ title: when.rest || text, date: when.date, time: when.time, repeat: when.repeat, respectQuietHours: quiet });
      }
      if (!r.ok) {
        setErrors(r.error.fieldErrors ?? {});
        setFailed(r.error.message);
        return;
      }
      toast.success(reminder ? "Reminder changed" : `Reminder set · ${r.data.when}`);
      setText("");
      setIgnore(false);
      onDone?.();
      router.refresh();
    });
  };

  const canSubmit = manual ? title.trim().length > 0 && Boolean(date) && Boolean(time) : Boolean(when) && text.trim().length > 0;

  return (
    <div role="group" aria-label={reminder ? "Change the reminder" : "New reminder"} className={cn("grid gap-3", !compact && "rounded-[var(--r-card)] border border-line bg-surface p-4 shadow-1 md:p-5")}>
      {!manual ? (
        <>
          <div className="space-y-1.5">
            <FieldLabel htmlFor={`${uid}-text`}>Remind me to…</FieldLabel>
            <Input
              ref={inputRef}
              id={`${uid}-text`}
              autoFocus={autoFocus}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (!e.target.value) setIgnore(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (canSubmit) submit();
                }
              }}
              placeholder="Pay rent every month on the 1st at 10am"
              maxLength={300}
              autoComplete="off"
              aria-describedby={`${uid}-chip`}
            />
            <div id={`${uid}-chip`} aria-live="polite" className="flex flex-wrap items-center gap-2 empty:hidden">
              {when ? (
                <WhenChip when={when} timeZone={timeZone} onClear={() => setIgnore(true)} />
              ) : text.trim().length > 2 ? (
                <span className="text-cell text-ink-2">Add when, like “tomorrow 3pm”, “in 2 hours” or “every Monday 9am”.</span>
              ) : null}
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="space-y-1.5">
            <FieldLabel htmlFor={`${uid}-title`}>Remind me to…</FieldLabel>
            <Input
              id={`${uid}-title`}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={300}
              aria-invalid={!!errors.title || undefined}
              aria-describedby={errors.title ? `${uid}-title-err` : undefined}
            />
            <FieldError id={`${uid}-title-err`} messages={errors.title} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <FieldLabel htmlFor={`${uid}-date`}>{repeat === "none" ? "Day" : "Starting"}</FieldLabel>
              <Input
                id={`${uid}-date`}
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="tabular-nums"
                aria-invalid={!!errors.date || undefined}
                aria-describedby={!errors.time && errors.date ? `${uid}-time-err` : undefined}
              />
            </div>
            <div className="space-y-1.5">
              <FieldLabel htmlFor={`${uid}-time`}>Time</FieldLabel>
              <Input
                id={`${uid}-time`}
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="tabular-nums"
                aria-invalid={!!errors.time || undefined}
                aria-describedby={errors.time ? `${uid}-time-err` : undefined}
              />
            </div>
          </div>
          <FieldError id={`${uid}-time-err`} messages={errors.time ?? errors.date} />
          <div className="space-y-1.5">
            <FieldLabel htmlFor={`${uid}-repeat`}>Repeat</FieldLabel>
            <Select value={repeat} onValueChange={(v) => setRepeat(v as RepeatRule)}>
              <SelectTrigger id={`${uid}-repeat`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REPEAT_RULES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {REPEAT_LABEL[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </>
      )}
      <label htmlFor={`${uid}-quiet`} className="flex items-start gap-2.5 text-body text-ink">
        <Checkbox id={`${uid}-quiet`} checked={quiet} onCheckedChange={(c) => setQuiet(c === true)} className="mt-0.5" />
        <span>
          Respect my quiet hours
          <span className="block text-cell text-ink-2">If it falls in your quiet hours, it waits until they end.</span>
        </span>
      </label>
      {failed && (
        <p role="alert" className="inline-flex items-start gap-1.5 text-cell text-bad-ink">
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {failed}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant={compact ? "tonal" : "primary"} onClick={() => canSubmit && submit()} aria-disabled={!canSubmit || pending || undefined}>
          {pending ? <Spinner /> : <AlarmClock aria-hidden />}
          {reminder ? "Save reminder" : "Set reminder"}
        </Button>
        {!attached && (
          <Button type="button" variant="ghost" onClick={() => setManual((m) => !m)}>
            {manual ? "Type it instead" : "Set the time yourself"}
          </Button>
        )}
        {compact && onDone && (
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}

function LaterMenu({ r, onPick, size = "sm" }: { r: ReminderItem; onPick: (c: LaterChoice) => void; size?: "sm" | "default" }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size={size} aria-label={`Remind me later about “${r.title}”`}>
          <Clock3 aria-hidden />
          Remind me later
          <ChevronDown aria-hidden data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Remind me again</DropdownMenuLabel>
        {LATER_CHOICES.map((c) => (
          <DropdownMenuItem key={c} onSelect={() => onPick(c)}>
            {LATER_LABEL[c]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Reminders (ME-04): set one, see what is coming and what already went off. */
export function RemindersPanel({ upcoming, earlier, timeZone }: { upcoming: ReminderItem[]; earlier: ReminderItem[]; timeZone: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const phone = usePhone();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<ReminderItem | null>(null);
  const highlight = params.get("r");
  const autoFocus = params.get("new") === "1";

  useEffect(() => {
    if (!highlight) return;
    document.getElementById(`reminder-${highlight}`)?.scrollIntoView({ block: "center" });
  }, [highlight]);

  const later = (r: ReminderItem, choice: LaterChoice) =>
    start(async () => {
      const res = await remindLaterAction({ id: r.id, choice });
      if (!res.ok) return void toast.error(res.error.message);
      toast.success(`Reminder moved · ${res.data.when}`);
      router.refresh();
    });

  const done = (r: ReminderItem) =>
    start(async () => {
      const res = await setReminderDoneAction({ id: r.id, done: true });
      if (!res.ok) return void toast.error(res.error.message);
      undoToast(r.repeat === "none" ? "Reminder done" : "Reminder stopped", () => setReminderDoneAction({ id: r.id, done: false }), () => router.refresh());
      router.refresh();
    });

  const turnOn = (r: ReminderItem) =>
    start(async () => {
      const res = await setReminderDoneAction({ id: r.id, done: false });
      if (!res.ok) return void toast.error(res.error.message);
      toast.success(res.data.status === "scheduled" ? `Reminder back on · ${res.data.when}` : "Its time has passed. Set a new time to use it again.");
      router.refresh();
    });

  const remove = (r: ReminderItem) =>
    start(async () => {
      const res = await deleteReminderAction({ id: r.id });
      if (!res.ok) return void toast.error(res.error.message);
      undoToast("Reminder deleted", () => restoreAction({ kind: "reminder", id: r.id }), () => router.refresh());
      router.refresh();
    });

  const row = (r: ReminderItem, section: "upcoming" | "earlier") => {
    const parent = r.todo ? { href: `/me?tab=todos&todo=${r.todo.id}`, label: r.todo.title, icon: SquareCheck } : r.note ? { href: `/me?tab=notes&note=${r.note.id}`, label: r.note.title, icon: NotebookText } : null;
    const fired = r.status === "fired";
    return (
      <li
        key={r.id}
        id={`reminder-${r.id}`}
        className={cn("grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 px-4 py-3.5 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-center", highlight === r.id && "bg-unread-bg")}
      >
        <AreaTile icon={r.repeat === "none" ? AlarmClock : Repeat} hue={r.status === "done" ? "slate" : "teal"} size="sm" />
        <div className="min-w-0">
          <p className={cn("text-body font-semibold text-ink", r.status === "done" && "font-normal text-ink-2")}>{r.title}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-cell text-ink-2">
            <span className="tabular-nums">
              {section === "upcoming" ? r.when : fired ? `Went off ${r.when.charAt(0).toLowerCase()}${r.when.slice(1)}` : `Done · last went off ${r.when.charAt(0).toLowerCase()}${r.when.slice(1)}`}
            </span>
            {r.repeat !== "none" && <span>{REPEAT_LABEL[r.repeat]}</span>}
            {r.respectQuietHours && (
              <span className="inline-flex items-center gap-1">
                <MoonStar aria-hidden className="size-3.5" />
                Waits for quiet hours
              </span>
            )}
            {parent && (
              <Link href={parent.href} className="inline-flex min-w-0 items-center gap-1 font-medium text-action-ink fine:hover:underline">
                <parent.icon aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate">{parent.label}</span>
              </Link>
            )}
          </p>
        </div>
        <div className="col-span-2 flex flex-wrap items-center gap-2 md:col-span-1 md:justify-end">
          {fired && <LaterMenu r={r} onPick={(c) => later(r, c)} />}
          {fired && (
            <Button variant="tonal" size="sm" onClick={() => done(r)}>
              <Check aria-hidden /> Done
            </Button>
          )}
          {r.status === "done" && (
            <Button variant="ghost" size="sm" onClick={() => turnOn(r)}>
              <Undo2 aria-hidden /> Turn back on
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="coarse:size-11" aria-label={`More for “${r.title}”`}>
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem onSelect={() => setEditing(r)}>
                <Pencil aria-hidden /> Change time or repeat
              </DropdownMenuItem>
              {section === "upcoming" && (
                <DropdownMenuItem onSelect={() => done(r)}>
                  <BellOff aria-hidden /> {r.repeat === "none" ? "Turn off" : "Stop repeating"}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => remove(r)}>
                <Trash2 aria-hidden /> Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <PrivateLine>Only you get these reminders. They arrive in the portal, as a desktop or phone notification, and in the Chrome extension.</PrivateLine>
      <ReminderForm timeZone={timeZone} autoFocus={autoFocus} />

      <section aria-labelledby="rem-up" className="space-y-3">
        <h2 id="rem-up" className="text-head text-ink">
          Coming up
        </h2>
        {upcoming.length === 0 ? (
          <EmptyState compact icon={AlarmClock} hue="teal" title="No reminders set." description="Reminders arrive in the portal, on your desktop or phone, and on the Chrome extension." />
        ) : (
          <ul aria-busy={pending || undefined} className="divide-y divide-line overflow-hidden rounded-[var(--r-card)] border border-line bg-surface shadow-1">
            {upcoming.map((r) => row(r, "upcoming"))}
          </ul>
        )}
      </section>

      {earlier.length > 0 && (
        <section aria-labelledby="rem-earlier" className="space-y-3">
          <h2 id="rem-earlier" className="text-head text-ink">
            Earlier
          </h2>
          <ul className="divide-y divide-line overflow-hidden rounded-[var(--r-card)] border border-line bg-surface shadow-1">{earlier.map((r) => row(r, "earlier"))}</ul>
        </section>
      )}

      <Sheet
        open={Boolean(editing)}
        onOpenChange={(o) => {
          if (o) return;
          setEditing(null);
          if (params.get("r")) {
            const next = new URLSearchParams(params.toString());
            next.delete("r");
            router.replace(`${pathname}?${next.toString()}`, { scroll: false });
          }
        }}
      >
        <SheetContent side={phone ? "bottom" : "right"} className="gap-0 sm:max-w-[32rem]">
          <SheetHeader className="border-b border-line pb-4">
            <SheetTitle>Change reminder</SheetTitle>
            <SheetDescription>Times are in your time zone ({timeZone.replace(/_/g, " ")}).</SheetDescription>
          </SheetHeader>
          <div className="overflow-y-auto px-6 py-5">{editing && <ReminderForm key={editing.id} timeZone={timeZone} reminder={editing} compact onDone={() => setEditing(null)} />}</div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
