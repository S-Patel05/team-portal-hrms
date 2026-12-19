import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Coffee, LogIn, LogOut, Moon, Utensils } from "lucide-react";
import type { ClockResultResponse, ClockView, MeResponse } from "@kw/contract";
import { api } from "@/lib/api";
import { messageOf } from "@/lib/errors";
import { formatDuration, formatTime, minutesBetween, spokenDuration } from "@/lib/format";
import { portalUrl } from "@/lib/portal";
import { intentItem, isFreshClockIntent, type Intent } from "@/lib/storage";
import { afterChange, K } from "../data";
import { useNow, useOnline } from "../hooks";
import { Button } from "../ui/button";
import { cn } from "../ui/cn";
import { Dot, ErrorLine, Skeleton } from "../ui/display";
import { Segmented } from "../ui/field";
import { useToast } from "../ui/toast";

type Clock = ClockView & { fetchedAt: number };

/** When this page (panel or popup) started: a shortcut's intent is judged against this, not against the clock's load time. */
const PAGE_STARTED_AT = Date.now();
type BreakKind = "break" | "lunch" | "prayer";

const MODE_LABEL = { office: "Office", remote: "Remote" } as const;
const BREAKS: { kind: BreakKind; label: string; icon: typeof Coffee }[] = [
  { kind: "break", label: "Break", icon: Coffee },
  { kind: "lunch", label: "Lunch", icon: Utensils },
  { kind: "prayer", label: "Prayer", icon: Moon },
];

/**
 * The clock band (EXT-03): its tint is the clock state (neutral out, green working, amber on a
 * break), then a sentence, a large live timer and one full-width action. Clocking in is instant;
 * clocking out asks once, in place (NOTES §9).
 */
export function ClockBand({ me, origin }: { me: MeResponse; origin: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const titleId = useId();
  const now = useNow(5000);
  const online = useOnline();
  const [confirming, setConfirming] = useState(false);
  const [choosingBreak, setChoosingBreak] = useState(false);
  const [mode, setMode] = useState<"office" | "remote" | null>(null);
  const [pendingBreak, setPendingBreak] = useState<BreakKind | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  const q = useQuery({
    queryKey: K.clock,
    queryFn: async (): Promise<Clock> => ({ ...(await api("clockGet")), fetchedAt: Date.now() }),
    refetchInterval: 60_000,
  });
  const clock = q.data;

  const act = useMutation({
    mutationFn: (run: () => Promise<ClockResultResponse>) => run(),
    onSuccess: (res) => {
      qc.setQueryData<Clock>(K.clock, { ...res.clock, fetchedAt: Date.now() });
      setConfirming(false);
      setChoosingBreak(false);
      toast({ message: res.message, tone: res.unchanged ? "info" : "success" });
      afterChange(qc, K.status, K.eod);
    },
    onError: (err) => toast({ message: messageOf(err), tone: "error" }),
  });

  const clockIn = () => act.mutate(() => api("clockIn", { body: { mode: mode ?? clock?.defaultMode ?? null } }));
  const clockOut = () => act.mutate(() => api("clockOut"));
  const startBreak = (kind: BreakKind) => {
    setPendingBreak(kind);
    act.mutate(() => api("breakStart", { body: { kind } }));
  };
  const endBreak = () => act.mutate(() => api("breakEnd"));

  // Alt+Shift+C (the "clock" shortcut): clock in at once; clocking out asks first. The shortcut
  // leaves an intent in storage and opens the panel; it is handled once the clock has loaded.
  const latest = useRef({ clock, clockIn, toast });
  useEffect(() => {
    latest.current = { clock, clockIn, toast };
  });
  const loaded = clock !== undefined;
  useEffect(() => {
    if (!loaded) return;
    const handle = (it: Intent | null) => {
      const c = latest.current.clock;
      if (!it || it.kind !== "clock" || !c) return;
      void intentItem.removeValue();
      if (!isFreshClockIntent(it.at, PAGE_STARTED_AT, Date.now())) {
        latest.current.toast({
          message: `The clock shortcut timed out. Press ${c.state === "out" ? "Clock in" : "Clock out"} below.`,
          tone: "info",
        });
        return;
      }
      if (c.state === "out") latest.current.clockIn();
      else setConfirming(true);
    };
    void intentItem.getValue().then(handle);
    return intentItem.watch(handle);
  }, [loaded]);

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);

  if (q.isPending) {
    return (
      <section aria-busy className="border-b border-border bg-card px-4 py-4">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="mt-3 h-9 w-32" />
        <Skeleton className="mt-4 h-11 w-full" />
      </section>
    );
  }
  if (q.isError || !clock) {
    return (
      <section className="border-b border-border bg-card px-4 py-4">
        <ErrorLine message={`Couldn’t load your clock. ${messageOf(q.error)}`} onRetry={() => void q.refetch()} />
      </section>
    );
  }

  const sinceFetch = (now - clock.fetchedAt) / 60_000;
  const worked = clock.workedMinutesToday + (clock.state === "in" ? sinceFetch : 0);
  const skew = Date.parse(clock.serverTime) - clock.fetchedAt;
  const breakMinutes = clock.openBreak ? minutesBetween(clock.openBreak.startedAt, now + skew) : 0;
  const zone = me.timezoneAbbr;
  const busy = act.isPending;
  const attention = clock.needsAttention.incomplete + clock.needsAttention.pendingCorrections;

  const band = clock.state === "in" ? "bg-success-soft border-success/25" : clock.state === "on_break" ? "bg-warning-soft border-warning/25" : "bg-card border-border";

  return (
    <section aria-labelledby={titleId} className={cn("kw-band border-b px-4 pt-4 pb-4", band)} data-clock-state={clock.state}>
      <div className="flex items-center gap-2">
        {clock.state === "in" && <Dot tone="success" live />}
        {clock.state === "on_break" && <Dot tone="warning" />}
        <h2 id={titleId} className="text-sub text-foreground">
          {clock.stateText}
        </h2>
      </div>

      {clock.state === "in" && (
        <p className="mt-1.5">
          <time data-figure className="text-figure text-foreground" aria-hidden>
            {formatDuration(worked)}
          </time>
          <span className="sr-only">{spokenDuration(worked)} worked today</span>
          <span aria-hidden className="ml-2 text-cell text-muted-foreground">
            worked today
          </span>
        </p>
      )}
      {clock.state === "on_break" && clock.openBreak && (
        <p className="mt-1.5">
          <time data-figure className="text-figure text-foreground" aria-hidden>
            {formatDuration(breakMinutes)}
          </time>
          <span className="sr-only">{spokenDuration(breakMinutes)} on break</span>
          <span aria-hidden className="ml-2 text-cell text-muted-foreground">
            on break
          </span>
        </p>
      )}

      <p className="mt-1 text-cell text-muted-foreground">
        {clock.state === "in" && clock.session && (
          <>
            Since <time className="font-medium text-foreground">{formatTime(clock.session.clockInAt, clock.timezone)} {zone}</time> · {MODE_LABEL[clock.session.workMode]}
          </>
        )}
        {clock.state === "on_break" && clock.openBreak && (
          <>
            Break started at <time className="font-medium text-foreground">{formatTime(clock.openBreak.startedAt, clock.timezone)} {zone}</time> · {formatDuration(worked)} worked today
          </>
        )}
        {clock.state === "out" && (
          <>
            {clock.shift?.isShiftDay ? (
              <>
                Your shift today:{" "}
                <time className="font-medium text-foreground">
                  {formatTime(clock.shift.start, clock.timezone)} – {formatTime(clock.shift.end, clock.timezone)} {zone}
                </time>
              </>
            ) : (
              "No shift planned today."
            )}
            {clock.workedMinutesToday > 0 && <> · {formatDuration(clock.workedMinutesToday)} worked today</>}
          </>
        )}
      </p>

      <div className="mt-4">
        {confirming ? (
          <div role="group" aria-label="Confirm clock out" className="kw-enter">
            <p className="text-ui font-semibold text-foreground">Clock out now? You worked {formatDuration(worked)} today.</p>
            <div className="mt-3 flex gap-2">
              <Button ref={confirmRef} variant="primary" size="lg" className="flex-1" busy={busy} disabled={!online} onClick={clockOut}>
                <LogOut aria-hidden />
                Clock out
              </Button>
              <Button variant="outline" size="lg" disabled={busy} onClick={() => setConfirming(false)}>
                Not now
              </Button>
            </div>
          </div>
        ) : choosingBreak ? (
          <div role="group" aria-label="Choose a break" className="kw-enter">
            <p className="text-ui font-semibold text-foreground">What kind of break?</p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {BREAKS.map((b) => (
                <Button
                  key={b.kind}
                  variant="outline"
                  size="lg"
                  className="px-2"
                  busy={busy && pendingBreak === b.kind}
                  disabled={!online || (busy && pendingBreak !== b.kind)}
                  onClick={() => startBreak(b.kind)}
                >
                  <b.icon aria-hidden />
                  {b.label}
                </Button>
              ))}
            </div>
            <Button variant="link" className="mt-2" onClick={() => setChoosingBreak(false)}>
              Back
            </Button>
          </div>
        ) : clock.state === "out" ? (
          <div className="grid gap-3">
            <Segmented label="Working from" value={mode ?? clock.defaultMode} onChange={setMode} options={[{ value: "office", label: "Office" }, { value: "remote", label: "Remote" }]} />
            <Button variant="primary" size="lg" className="w-full" busy={busy} disabled={!online} onClick={clockIn}>
              <LogIn aria-hidden />
              Clock in
            </Button>
          </div>
        ) : clock.state === "in" ? (
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <Button variant="primary" size="lg" busy={busy} disabled={!online} onClick={() => setConfirming(true)}>
              <LogOut aria-hidden />
              Clock out
            </Button>
            <Button variant="outline" size="lg" disabled={busy || !online} onClick={() => setChoosingBreak(true)}>
              <Coffee aria-hidden />
              Take a break
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <Button variant="primary" size="lg" busy={busy} disabled={!online} onClick={endBreak}>
              End break
            </Button>
            <Button variant="outline" size="lg" disabled={busy || !online} onClick={() => setConfirming(true)}>
              <LogOut aria-hidden />
              Clock out
            </Button>
          </div>
        )}
        {!online && <p className="mt-2 text-cell text-muted-foreground">The clock buttons are off while you’re offline, so no time is recorded late.</p>}
      </div>

      {attention > 0 && (
        <a
          href={portalUrl(origin, clock.needsAttention.href)}
          target="_blank"
          rel="noreferrer"
          className="mt-3 flex items-start gap-2 rounded-sm text-cell font-medium text-warning hover:underline"
        >
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {clock.needsAttention.incomplete > 0
            ? `${clock.needsAttention.incomplete} ${clock.needsAttention.incomplete === 1 ? "day is" : "days are"} missing a clock-out. Fix it in the portal.`
            : `${clock.needsAttention.pendingCorrections} time ${clock.needsAttention.pendingCorrections === 1 ? "correction is" : "corrections are"} waiting for approval.`}
        </a>
      )}
    </section>
  );
}
