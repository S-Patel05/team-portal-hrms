"use client";

import { useId, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight, Building2, CircleAlert, House } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { requestCorrectionAction } from "../actions";
import { fmtDayLong, fmtDuration } from "./format";

export interface CorrectableSession {
  id: string;
  /** Local date of the clock-in (YYYY-MM-DD, employee zone). */
  date: string;
  clockIn: string; // HH:mm local
  clockOut: string | null; // HH:mm local
  breakMinutes: number;
  workMode: "office" | "remote";
  label: string;
}

/** "18:00" → "6:00 PM" (the input keeps the 24-hour value; people read the 12-hour one). */
function spoken(hhmm: string | null): string {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return "none";
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function FieldError({ children }: { children?: string }) {
  if (!children) return null;
  return (
    <p role="alert" className="flex items-center gap-1.5 text-meta font-medium text-bad-ink">
      <CircleAlert aria-hidden className="size-4 shrink-0" />
      {children}
    </p>
  );
}

/**
 * "Fix this day" (ATT-05, SURFACE-GUIDE §7): a sheet that shows the original record and the change you
 * ask for side by side ("Clock-out: none → 6:00 PM"), a reason, and the promise "Your lead approves
 * this. The original stays on record." Times are entered in the employee's own zone; a clock-out at or
 * before the clock-in means the next day. Without a session it adds a day you worked but never clocked.
 */
export function CorrectionDialog({
  session,
  timezoneLabel,
  trigger,
  defaultOpen,
  maxDate,
}: {
  session?: CorrectableSession | null;
  timezoneLabel: string;
  trigger: ReactNode;
  defaultOpen?: boolean;
  maxDate: string;
}) {
  const id = useId();
  const router = useRouter();
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const [date, setDate] = useState(session?.date ?? maxDate);
  const [clockIn, setClockIn] = useState(session?.clockIn ?? "09:00");
  const [clockOut, setClockOut] = useState(session?.clockOut ?? "18:00");
  const [breakMinutes, setBreakMinutes] = useState(String(session?.breakMinutes ?? 60));
  const [workMode, setWorkMode] = useState<"office" | "remote">(session?.workMode ?? "remote");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const nextDay = clockOut <= clockIn;

  const submit = () =>
    start(async () => {
      setErrors({});
      setFormError(null);
      const r = await requestCorrectionAction({
        sessionId: session?.id ?? null,
        date,
        clockIn,
        clockOut,
        breakMinutes: Number(breakMinutes || 0),
        workMode,
        reason,
      });
      if (!r.ok) {
        setErrors(r.error.fieldErrors ?? {});
        setFormError(r.error.message);
        return;
      }
      toast.success("Fix sent for approval", { description: "Your original record stays as it is until it is approved." });
      setOpen(false);
      router.refresh();
    });

  const err = (k: string) => errors[k]?.[0];

  // What changes, in words (only the lines that differ).
  const changes = session
    ? ([
        ["Clock-in", spoken(session.clockIn), spoken(clockIn)],
        ["Clock-out", spoken(session.clockOut), `${spoken(clockOut)}${nextDay ? " (next day)" : ""}`],
        ["Breaks", fmtDuration(session.breakMinutes), fmtDuration(Number(breakMinutes || 0))],
        ["Where", session.workMode === "office" ? "Office" : "Remote", workMode === "office" ? "Office" : "Remote"],
      ] as const).filter(([, a, b]) => a !== b)
    : [];

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent side="right" className="gap-0">
        <SheetHeader className="border-b border-line pb-4">
          <SheetTitle>{session ? "Fix this day" : "Add a day you worked"}</SheetTitle>
          <SheetDescription>
            {session ? `${fmtDayLong(session.date)}. ` : ""}Your lead, then your manager, approves it. The original stays on record.
          </SheetDescription>
        </SheetHeader>
        <form
          id={`${id}-form`}
          className="flex-1 space-y-5 overflow-y-auto px-5 py-5"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {session && (
            <section aria-labelledby={`${id}-was`} className="rounded-[var(--r-tile)] border border-line bg-raised px-4 py-3">
              <h3 id={`${id}-was`} className="text-meta font-semibold text-ink-2">
                What we have now
              </h3>
              <p className="mt-1 text-body text-ink tabular">
                In {spoken(session.clockIn)} · Out {spoken(session.clockOut)} · Breaks {fmtDuration(session.breakMinutes)} · {session.workMode === "office" ? "Office" : "Remote"}
              </p>
            </section>
          )}

          <div className="grid grid-cols-2 gap-3">
            {!session && (
              <div className="col-span-2 space-y-1.5">
                <Label htmlFor={`${id}-date`}>Day you worked</Label>
                <Input id={`${id}-date`} type="date" value={date} max={maxDate} onChange={(e) => setDate(e.target.value)} required aria-invalid={Boolean(err("date"))} />
                {date && <p className="text-meta text-ink-2">{fmtDayLong(date)}</p>}
                <FieldError>{err("date")}</FieldError>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-in`}>Clock-in time</Label>
              <Input id={`${id}-in`} type="time" value={clockIn} onChange={(e) => setClockIn(e.target.value)} required aria-invalid={Boolean(err("clockIn"))} className="tabular" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-out`}>Clock-out time</Label>
              <Input id={`${id}-out`} type="time" value={clockOut} onChange={(e) => setClockOut(e.target.value)} required aria-invalid={Boolean(err("clockOut"))} aria-describedby={`${id}-out-hint`} className="tabular" />
            </div>
            <p id={`${id}-out-hint`} className={cn("col-span-2 -mt-1 text-meta", nextDay ? "font-medium text-ink" : "text-ink-2")}>
              Times are {timezoneLabel}.{nextDay ? " The clock-out is on the next day." : ""}
            </p>
            <div className="col-span-2">
              <FieldError>{err("clockIn") ?? err("clockOut")}</FieldError>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-break`}>Breaks, in minutes</Label>
              <Input id={`${id}-break`} type="number" inputMode="numeric" min={0} max={600} value={breakMinutes} onChange={(e) => setBreakMinutes(e.target.value)} aria-invalid={Boolean(err("breakMinutes"))} className="tabular" />
              <FieldError>{err("breakMinutes")}</FieldError>
            </div>
            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 text-ui font-semibold text-ink">Where</legend>
              <div role="group" aria-label="Where you worked" className="inline-flex h-10 w-full rounded-[12px] bg-raised p-[3px] coarse:h-11">
                {(["office", "remote"] as const).map((m) => {
                  const Icon = m === "office" ? Building2 : House;
                  return (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={workMode === m}
                      onClick={() => setWorkMode(m)}
                      className={cn(
                        "inline-flex flex-1 items-center justify-center gap-1.5 rounded-[9px] text-ui font-medium outline-none transition-colors duration-(--dur-hover) ease-out focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus",
                        workMode === m ? "bg-surface text-ink shadow-1" : "text-ink-2 fine:hover:text-ink",
                      )}
                    >
                      <Icon aria-hidden className="size-4" />
                      {m === "office" ? "Office" : "Remote"}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          </div>

          {session && (
            <section aria-labelledby={`${id}-change`} aria-live="polite">
              <h3 id={`${id}-change`} className="text-meta font-semibold text-ink-2">
                What you are asking to change
              </h3>
              {changes.length ? (
                <ul className="mt-2 divide-y divide-line rounded-[var(--r-tile)] border border-line">
                  {changes.map(([label, was, now]) => (
                    <li key={label} className="flex flex-wrap items-center gap-x-2 px-4 py-2.5 text-body tabular">
                      <span className="w-24 shrink-0 font-semibold text-ink">{label}</span>
                      <span className="text-ink-2">{was}</span>
                      <ArrowRight aria-label="changes to" className="size-4 text-ink-3" />
                      <span className="font-semibold text-ink">{now}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-body text-ink-2">Nothing yet. Change a time above.</p>
              )}
            </section>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-reason`}>What happened?</Label>
            <Textarea
              id={`${id}-reason`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For example: I forgot to clock out after the release call."
              rows={3}
              maxLength={500}
              required
              aria-invalid={Boolean(err("reason"))}
            />
            <FieldError>{err("reason")}</FieldError>
          </div>
          {formError && !Object.keys(errors).length && (
            <p role="alert" className="flex items-center gap-1.5 text-body font-medium text-bad-ink">
              <CircleAlert aria-hidden className="size-4 shrink-0" />
              {formError}
            </p>
          )}
        </form>
        <SheetFooter className="flex-row items-center justify-end gap-2 border-t border-line">
          <Button variant="outline" onClick={() => setOpen(false)} aria-disabled={pending || undefined}>
            Cancel
          </Button>
          <Button type="submit" form={`${id}-form`} variant="primary" aria-disabled={pending || undefined}>
            {pending && <Spinner data-icon="inline-start" />}
            {pending ? "Sending…" : "Send for approval"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
