"use client";

import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { ChevronDown, CircleAlert, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { clearPresenceAction, setPresenceAction } from "../actions";
import { describeExpiry, EXPIRY_LABELS, EXPIRY_PRESETS, SETTABLE_STATUSES, STATUS_META, type ExpiryPreset, type PresenceDTO, type SettableStatus } from "../statuses";
import { seedPresence, usePresence } from "./use-presence";

import { PresenceGlyph } from "@/components/shell/glyphs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PresencePill } from "./presence-badge";

/** Drawn presence glyph (DIRECTION.md §5.7): filled / half / Ink / hollow / dash / struck, never colour alone. */
function Dot({ status, className }: { status: PresenceDTO["status"]; className?: string }) {
  return <PresenceGlyph status={status} size={8} className={className} />;
}

function defaultExpiryFor(status: SettableStatus): ExpiryPreset {
  if (status === "available") return "never";
  if (status === "off") return "tomorrow";
  if (status === "prayer" || status === "on_break" || status === "away") return "30m";
  return "1h";
}

/**
 * Lunch and Prayer break are breaks, not statuses (E4): the Clock menu starts them and pauses work time,
 * and the status follows by itself. The picker leaves them out (unless one is already set by hand).
 */
const BREAK_STATUSES: readonly string[] = ["lunch", "prayer"];

/** "HH:mm" for the next round hour plus `ahead` hours in `timeZone` (2:23 PM → 4:00 PM with ahead 1). */
function roundHourAhead(timeZone: string, ahead: number): string {
  const h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone }).format(new Date()));
  return `${String(Math.min(h + 1 + ahead, 23)).padStart(2, "0")}:00`;
}
const wall = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

/** The status form (PRES-01/02): status, optional message, expiry. */
function StatusForm({ current, readOnly, onDone, onCancel }: { current: PresenceDTO; readOnly: boolean; onDone?: () => void; onCancel?: () => void }) {
  const id = useId();
  const initialStatus: SettableStatus = (SETTABLE_STATUSES as readonly string[]).includes(current.status) && current.source === "manual" ? (current.status as SettableStatus) : "available";
  const [status, setStatus] = useState<SettableStatus>(initialStatus);
  const [message, setMessage] = useState(current.source === "manual" ? (current.message ?? "") : "");
  const [expiry, setExpiry] = useState<ExpiryPreset>(current.source === "manual" ? "never" : defaultExpiryFor(initialStatus));
  const [untilTime, setUntilTime] = useState(() => roundHourAhead(current.timezone, 1));
  const timeChips = [...new Set([0, 1, 2].map((a) => roundHourAhead(current.timezone, a)))];
  const choices = SETTABLE_STATUSES.filter((s) => !BREAK_STATUSES.includes(s) || s === initialStatus);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const save = () =>
    start(async () => {
      setError(null);
      const r = await setPresenceAction({ status, message: message.trim() || null, expiry, untilTime: expiry === "until_time" ? untilTime : null });
      if (!r.ok) {
        setError(r.error.fieldErrors?.untilTime?.[0] ?? r.error.fieldErrors?.message?.[0] ?? r.error.message);
        return;
      }
      seedPresence([r.data]);
      const until = describeExpiry(r.data.expiresAt, new Date(), r.data.timezone);
      toast.success(`Status: ${STATUS_META[r.data.status].label}${until ? ` ${until}` : ""}`);
      onDone?.();
    });
  const clear = () =>
    start(async () => {
      const r = await clearPresenceAction({});
      if (!r.ok) return void toast.error(r.error.message);
      seedPresence([r.data]);
      toast.success(`Status cleared · now ${STATUS_META[r.data.status].label}`);
      onDone?.();
    });

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <fieldset>
        <legend className="mb-2 text-ui text-ink">Status</legend>
        <div role="radiogroup" aria-label="Status" className="grid grid-cols-2 gap-1">
          {choices.map((s) => {
            const active = status === s;
            return (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setStatus(s);
                  if (current.source !== "manual" || s !== current.status) setExpiry(defaultExpiryFor(s));
                }}
                className={cn(
                  "kw-control flex min-h-9 items-center gap-2 rounded-sm border px-2.5 py-1.5 text-left text-cell leading-tight transition-colors duration-(--dur-ui) ease-out coarse:min-h-11",
                  active ? "border-signal/50 bg-signal-soft font-medium text-ink" : "border-line text-ink fine:hover:bg-slab-2",
                )}
              >
                <Dot status={s} />
                <span>{STATUS_META[s].label}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-meta text-ink-2">Going for lunch or prayer? Pick it in the Clock menu instead, so your work time pauses.</p>
      </fieldset>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-msg`}>Message (optional)</Label>
        <Input id={`${id}-msg`} value={message} maxLength={100} onChange={(e) => setMessage(e.target.value)} placeholder={STATUS_META[status].hint} autoComplete="off" />
      </div>
      <div className="grid grid-cols-[1fr_auto] items-end gap-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-exp`}>Clear after</Label>
          <Select value={expiry} onValueChange={(v) => setExpiry(v as ExpiryPreset)}>
            <SelectTrigger id={`${id}-exp`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EXPIRY_PRESETS.map((p) => (
                <SelectItem key={p} value={p}>
                  {EXPIRY_LABELS[p]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {expiry === "until_time" && (
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-time`}>Time</Label>
            <Input id={`${id}-time`} type="time" value={untilTime} onChange={(e) => setUntilTime(e.target.value)} className="w-28" required />
          </div>
        )}
      </div>
      {expiry === "until_time" && (
        <div role="group" aria-label="Pick a time" className="-mt-2 flex flex-wrap gap-1.5">
          {timeChips.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={untilTime === t}
              onClick={() => setUntilTime(t)}
              className={cn(
                "kw-press inline-flex h-9 items-center rounded-full border px-3 text-ui font-medium transition-colors duration-(--dur-hover) ease-out coarse:h-11",
                untilTime === t ? "border-transparent bg-action-tint text-action-tint-ink" : "border-line-strong bg-surface text-ink-2 fine:hover:bg-raised fine:hover:text-ink",
              )}
            >
              {wall(t)}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="flex items-center gap-2 text-cell text-bad">
          <CircleAlert className="size-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={clear} aria-disabled={pending || readOnly || current.source !== "manual" || undefined}>
          Clear status
        </Button>
        {onCancel && (
          <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={onCancel} aria-disabled={pending || undefined}>
            Cancel
          </Button>
        )}
        <Button type="submit" size="sm" aria-disabled={pending || readOnly || undefined}>
          {pending && <Spinner data-icon="inline-start" />}
          Save status
        </Button>
      </div>
      {readOnly && <p className="text-cell text-ink-muted">You’re viewing as another user, so the status can’t be changed.</p>}
    </form>
  );
}

/** Header presence pill (PRES-01): current status at a glance; click to change. */
export function HeaderPresenceControl({ initial, readOnly }: { initial: PresenceDTO; readOnly: boolean }) {
  const live = usePresence(initial.employeeId, initial) ?? initial;
  const [open, setOpen] = useState(false);
  const meta = STATUS_META[live.status];
  const until = describeExpiry(live.expiresAt, new Date(), live.timezone);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="max-w-56 gap-2 px-2 sm:px-3" aria-label={`${live.message || meta.short}, your status: ${meta.label}${until ? `, ${until}` : ""}. Change status`}>
          <Dot status={live.status} />
          {/* Phones: the glyph alone (the label is in aria-label and the popover). */}
          <span className="hidden truncate sm:inline">
            {live.message || meta.short}
            {until && <span className="font-normal text-ink-muted"> · {until}</span>}
          </span>
          <ChevronDown className="hidden opacity-60 sm:block" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[22rem] max-w-[calc(100vw-1.5rem)]">
        <div className="mb-3 flex items-start gap-2">
          <Dot status={live.status} className="mt-1.5" />
          <div className="min-w-0">
            <p className="text-body font-medium text-ink">{meta.label}</p>
            <p className="truncate text-cell text-ink-muted">
              {live.message ?? (live.source === "manual" ? "No message" : live.source === "leave" ? "Set from approved leave" : "Set from your attendance")}
              {until ? ` · ${until}` : ""}
            </p>
          </div>
        </div>
        <StatusForm key={`${live.status}:${live.expiresAt}:${live.message}`} current={live} readOnly={readOnly} onDone={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/** Inline status panel (dashboard "Today" card, attendance page). */
export function PresencePanel({ initial, readOnly }: { initial: PresenceDTO; readOnly: boolean }) {
  const live = usePresence(initial.employeeId, initial) ?? initial;
  const [editing, setEditing] = useState(false);
  const meta = STATUS_META[live.status];
  const until = describeExpiry(live.expiresAt, new Date(), live.timezone);
  const detail = live.message ?? (live.source === "manual" ? "No message" : live.source === "leave" ? "Set from approved leave" : "Updates with your clock and breaks");
  if (!editing) {
    // A ledger row (DIRECTION.md §5.3): label · the status as glyph + word · one quiet action.
    return (
      <div className="ledger-row ledger-row--two">
        <div className="min-w-0">
          <p className="text-cell font-medium text-ink-muted">Your status</p>
          {/* The status pill crossfades on change (200ms); the "until" note reads the clock, so SSR and hydration may straddle a minute (server text kept). */}
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span key={live.status} className="kw-fade" title={meta.hint}>
              <PresencePill status={live.status} />
            </span>
            <span className="truncate text-cell text-ink-muted" suppressHydrationWarning>
              {until ? `${detail} · ${until}` : detail}
            </span>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={() => !readOnly && setEditing(true)} aria-disabled={readOnly || undefined} aria-expanded={false}>
          <Pencil data-icon="inline-start" />
          Change status
        </Button>
      </div>
    );
  }
  return (
    <div className="pt-1">
      <StatusForm current={live} readOnly={readOnly} onDone={() => setEditing(false)} onCancel={() => setEditing(false)} />
    </div>
  );
}

/** Live presence badge for any colleague (directory, team views). */
export function LivePresenceBadge({ employeeId, initial, showMessage = true, className }: { employeeId: string; initial?: PresenceDTO | null; showMessage?: boolean; className?: string }) {
  const p = usePresence(employeeId, initial);
  if (!p) return <span className={cn("text-cell text-ink-muted", className)}>—</span>;
  const meta = STATUS_META[p.status];
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2 text-cell", className)} title={p.message ? `${meta.label}: ${p.message}` : meta.label}>
      <PresencePill status={p.status} />
      {showMessage && p.message && <span className="truncate text-ink-muted">{p.message}</span>}
    </span>
  );
}

/** Live presence dot for avatars (pass to `<UserAvatar presence={…} />`). */
export function LivePresenceDot({ employeeId, initial }: { employeeId: string; initial?: PresenceDTO | null }) {
  const p = usePresence(employeeId, initial);
  if (!p) return null;
  const meta = STATUS_META[p.status];
  return <PresenceGlyph status={p.status} size={10} label={p.message ? `${meta.label}: ${p.message}` : meta.label} />;
}

/**
 * The status picker as a dialog (opened from the merged clock / status control in the top bar,
 * DIRECTION-V2 §6.4): one control in the header, the full form in a focused dialog.
 */
export function PresenceStatusDialog({ initial, readOnly, open, onOpenChange }: { initial: PresenceDTO; readOnly: boolean; open: boolean; onOpenChange: (open: boolean) => void }) {
  const live = usePresence(initial.employeeId, initial) ?? initial;
  const until = describeExpiry(live.expiresAt, new Date(), live.timezone);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[26rem]">
        <DialogHeader>
          <DialogTitle>Set your status</DialogTitle>
          <DialogDescription>Colleagues see it next to your name. It does not change your clock.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2 text-cell text-ink-muted">
          <span>Now</span>
          <PresencePill status={live.status} />
          {live.message && <span className="truncate">{live.message}</span>}
          {until && <span>{until}</span>}
        </div>
        <StatusForm key={`${live.status}:${live.expiresAt}:${live.message}`} current={live} readOnly={readOnly} onDone={() => onOpenChange(false)} onCancel={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * The live status word for the merged header control: a status someone chose that changes what
 * colleagues should expect (meeting, focus, away) wins over the clock's own word.
 */
export function LiveStatusWord({ initial, fallback }: { initial: PresenceDTO; fallback: string }) {
  const live = usePresence(initial.employeeId, initial) ?? initial;
  const shows = live.source === "manual" && live.status !== "available" && live.status !== "off";
  return <>{shows ? STATUS_META[live.status].short : fallback}</>;
}
