import { cache, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Banknote, Clock, Coffee, Inbox, Moon, NotebookPen, Sun, TreePalm, UserRoundPlus, Wallet, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AreaTile } from "@/components/shell/area-tile";
import type { AreaHue } from "@/components/shell/area";
import { RouteLine, type RouteStation } from "@/components/shell/route-line";
import { UserAvatar } from "@/components/shell/user-avatar";
import type { Actor } from "@/platform/authz/actor";
import { can } from "@/platform/authz/policy";
import { fmtMoneyCode } from "@/platform/money/display";
import { fmtClock, fmtHm, fmtListDay, hourIn } from "@/platform/time/display";
import { getMyDay, getWorkingNow } from "@/modules/attendance/service";
import { toClockStateDTO, liveWorkedMinutes, MODE_LABELS, BREAK_LABELS, type ClockStateDTO } from "@/modules/attendance/dto";
import { bucketRows } from "@/modules/attendance/presence-buckets";
import { myEodState } from "@/modules/eod/service";
import { latestMySlip, listRuns, type RunListRow } from "@/modules/payroll/service";
import { listOpenChecklists } from "@/modules/org/service";
import { cityOf } from "@/components/shell/city";
import { officeZones, otherOfficeZone } from "@/platform/region";
import { loadRegion } from "@/modules/settings/region";
import { isoListDay } from "../format";
import { DecisionRows } from "./decision-rows";
import { getInbox } from "@/modules/approvals-ui/service";
import { HeroClockActions } from "./hero-actions";
import { employeeHeroKind } from "../hero-state";

async function settle<T>(p: () => Promise<T>): Promise<T | null> {
  try {
    return await p();
  } catch {
    return null;
  }
}

/**
 * The Home hero (DIRECTION-V3 §9 Hero panel, SURFACE-GUIDE §3): the one tinted zone on the screen. An
 * area tile, ONE sentence about the person's situation (25px, the voice face), one support line, ONE
 * action (filled only when it is the screen's primary), then the day as a route line or, for leads
 * and managers, the team right now. Every word comes from live state; it never shows an event that
 * has not happened as done.
 */
function HeroPanel({ icon, hue, sentence, support, action, footer, label }: { icon: LucideIcon; hue: AreaHue; sentence: ReactNode; support?: ReactNode; action?: ReactNode; footer?: ReactNode; label: string }) {
  return (
    <section aria-label={label} className="kw-hero overflow-hidden">
      <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:gap-5 md:p-7">
        <AreaTile icon={icon} hue={hue} size="lg" className="bg-surface" />
        <div className="min-w-0 flex-1">
          <h2 className="kw-hero-sentence text-ink">{sentence}</h2>
          {support && <p className="mt-2 max-w-[62ch] text-body text-ink-2">{support}</p>}
          {action && <div className="mt-5">{action}</div>}
        </div>
      </div>
      {footer && <div className="border-t border-[color-mix(in_oklab,var(--action)_14%,var(--line))] px-5 pt-5 pb-4 md:px-7 md:pb-5">{footer}</div>}
    </section>
  );
}

/* ------------------------------------------------------------------ employee */

function dayRoute(s: ClockStateDTO, now: Date, eodOpen: boolean): RouteStation[] {
  const tz = s.timezone;
  const first = s.sessionsToday[0];
  if (!first) return [];
  const stations: RouteStation[] = [];
  stations.push({ key: "in", name: "Clocked in", when: `${fmtClock(first.clockInAt, tz)} · ${MODE_LABELS[s.open?.workMode ?? s.defaultMode]}`, state: "done" });
  const worked = liveWorkedMinutes(s, now);
  if (s.open?.openBreak) {
    stations.push({ key: "break", name: BREAK_LABELS[s.open.openBreak.kind], when: `Since ${fmtClock(s.open.openBreak.startedAt, tz)}`, state: "break" });
  }
  if (s.open) {
    const end = s.shift?.isShiftDay ? new Date(s.shift.endIso) : null;
    const start = s.shift?.isShiftDay ? new Date(s.shift.startIso) : null;
    // Clocked in before the shift (early starters, night workers): never count "time left" from before it starts.
    const left =
      start && start > now
        ? `Your shift starts at ${fmtClock(start, tz)}`
        : end && end > now
          ? `${fmtHm((end.getTime() - now.getTime()) / 60_000)} left in your shift`
          : `${fmtHm(worked)} worked`;
    stations.push({ key: "now", name: `Now · ${fmtClock(now, tz)}`, when: left, state: "now" });
  } else if (s.lastClockOutIso) {
    stations.push({ key: "out", name: "Clocked out", when: `${fmtClock(s.lastClockOutIso, tz)} · ${fmtHm(worked)} worked`, state: "done" });
  }
  if (eodOpen) {
    const due = s.shift?.isShiftDay ? `Due ${fmtClock(s.shift.endIso, tz)}` : "Due today";
    stations.push({ key: "eod", name: "End-of-day report", when: due, state: "todo" });
  } else if (s.open && s.shift?.isShiftDay && new Date(s.shift.endIso) > now) {
    stations.push({ key: "end", name: "Shift ends", when: fmtClock(s.shift.endIso, tz), state: "todo" });
  }
  return stations;
}

/** One read per request for the employee hero, shared with Home's attention list (React `cache`). */
export const employeeHeroFacts = cache(async (actor: Actor, now: Date) => {
  const [day, slip, eod] = await Promise.all([
    can(actor, "attendance.self") ? settle(() => getMyDay(actor, now)) : null,
    can(actor, "salary.self") ? settle(() => latestMySlip(actor)) : null,
    can(actor, "eod.self") ? settle(() => myEodState(actor)) : null,
  ]);
  const s = day ? toClockStateDTO(day, actor.employeeId, actor.readOnly) : null;
  const eodOpen = !!eod && eod.isWorkingDay && (eod.status === "missing" || eod.status === "draft");
  const slipWaiting = !!slip && !!slip.pkr && !slip.acknowledged;
  return { s, slip, eod, eodOpen, slipWaiting };
});

export { employeeHeroKind, type EmployeeHeroKind } from "../hero-state";

export async function EmployeeHero({ actor, now }: { actor: Actor; now: Date }) {
  const f = await employeeHeroFacts(actor, now);
  const kind = employeeHeroKind(f, now);
  const { s, slip } = f;
  const tz = actor.timezone;
  const first = actor.name.split(" ")[0];
  const start = s?.shift?.isShiftDay ? new Date(s.shift.startIso) : null;
  const end = s?.shift?.isShiftDay ? new Date(s.shift.endIso) : null;
  const route = s ? dayRoute(s, now, f.eodOpen) : [];
  const routeFooter = route.length > 0 ? <RouteLine stations={route} label="Your day" /> : undefined;
  const worked = s ? liveWorkedMinutes(s, now) : 0;
  const key = s ? `${s.open?.id ?? "none"}-${s.open?.openBreak?.startedAt ?? ""}-${s.lastClockOutIso ?? ""}` : "none";

  switch (kind) {
    case "clock-in":
      return (
        <HeroPanel
          label="Your day"
          icon={Clock}
          hue="sky"
          sentence="You haven’t clocked in yet."
          support={start && end ? `Your shift is ${fmtClock(start, tz)} – ${fmtClock(end, tz)}. Pick where you are working today.` : "Pick where you are working today."}
          action={<HeroClockActions key={key} initial={s!} kind="clock-in" />}
        />
      );
    case "salary":
      return (
        <HeroPanel
          label="Your salary"
          icon={Wallet}
          hue="lime"
          sentence={`Did your ${slip!.periodLabel.split(" ")[0]} salary arrive?`}
          support={
            <>
              We sent <strong className="font-semibold text-ink">{fmtMoneyCode(slip!.net)}</strong>. Your bank should show{" "}
              <strong className="font-semibold text-ink">{fmtMoneyCode(slip!.pkr!)}</strong>.
            </>
          }
          action={
            <Button asChild size="lg" className="h-12 px-6 text-body">
              <Link href={`/my/salary?slip=${slip!.id}`}>
                Check and confirm <ArrowRight data-icon="inline-end" aria-hidden />
              </Link>
            </Button>
          }
          footer={routeFooter}
        />
      );
    case "break": {
      const b = s!.open!.openBreak!;
      const mins = (now.getTime() - new Date(b.startedAt).getTime()) / 60_000;
      const what = b.kind === "prayer" ? "a prayer break" : b.kind === "lunch" ? "lunch" : "a break";
      return (
        <HeroPanel
          label="Your day"
          icon={Coffee}
          hue="gold"
          sentence={`You’re on ${what} · ${fmtHm(mins)}`}
          support={`You started at ${fmtClock(b.startedAt, tz)}. Press End break when you’re back.`}
          action={<HeroClockActions key={key} initial={s!} kind="break" />}
          footer={routeFooter}
        />
      );
    }
    case "report":
      return (
        <HeroPanel
          label="Your day"
          icon={NotebookPen}
          hue="indigo"
          sentence={end && end > now ? `Your end-of-day report is due at ${fmtClock(end, tz)}.` : "Your end-of-day report for today is still open."}
          support="Say what you did, what is next, and anything blocking you. It takes about 3 minutes."
          action={
            <Button asChild size="lg" className="h-12 px-6 text-body">
              <Link href="/eod">
                <NotebookPen data-icon="inline-start" aria-hidden /> Write end-of-day report
              </Link>
            </Button>
          }
          footer={routeFooter}
        />
      );
    case "working": {
      const left =
        start && start > now
          ? ` Your shift starts at ${fmtClock(start, tz)}.`
          : end && end > now
            ? ` ${fmtHm((end.getTime() - now.getTime()) / 60_000)} left in your shift.`
            : "";
      return (
        <HeroPanel
          label="Your day"
          icon={Clock}
          hue="green"
          sentence={`You’ve worked ${fmtHm(worked)}.${left}`}
          support={`Clocked in at ${fmtClock(s!.open!.clockInAt, tz)} · ${MODE_LABELS[s!.open!.workMode]}.`}
          action={<HeroClockActions key={key} initial={s!} kind="working" />}
          footer={routeFooter}
        />
      );
    }
    case "done":
      return <HeroPanel label="Your day" icon={Sun} hue="gold" sentence={`You’re done for today, ${first}.`} support={`You worked ${fmtHm(worked)}. See you on your next shift.`} footer={routeFooter} />;
    case "day-off":
      return <HeroPanel label="Your day" icon={TreePalm} hue="teal" sentence="No shift today. Enjoy your day off." support="If you are working anyway, you can still clock in from the Clock button." />;
    case "later":
      return (
        <HeroPanel
          label="Your day"
          icon={Clock}
          hue="sky"
          sentence={`Your shift starts at ${fmtClock(start!, tz)}.`}
          support="You can clock in from here when you start."
          action={<HeroClockActions key={key} initial={s!} kind="clock-in" />}
        />
      );
    default:
      return <HeroPanel label="Your day" icon={Sun} hue="gold" sentence={`Welcome back, ${first}.`} support="What needs you today is listed below." />;
  }
}

/* ------------------------------------------------------------------ leads and managers */

type Group = { key: string; title: string; people: { id: string; name: string; photo: string | null }[]; note?: string; mark: ReactNode };

function relativeWhen(at: Date, now: Date, tz: string) {
  const d = fmtListDay(at, tz);
  const today = fmtListDay(now, tz);
  const yesterday = fmtListDay(new Date(now.getTime() - 86_400_000), tz);
  const day = d === today ? "today" : d === yesterday ? "yesterday" : `on ${d}`;
  return `${day} at ${fmtClock(at, tz)}`;
}

function TeamBoard({ groups }: { groups: Group[] }) {
  return (
    <div>
      <h3 className="mb-3 text-label text-ink-2">Your team right now</h3>
      <ul className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
        {groups.map((g) => (
          <li key={g.key} className="min-w-0 rounded-[var(--r-tile)] border border-line bg-surface p-3.5">
            <p className="flex items-center gap-2 text-ui font-semibold text-ink">
              {g.mark}
              {g.title}
              <span className="tabular font-medium text-ink-2">{g.people.length}</span>
            </p>
            {g.people.length > 0 ? (
              <div className="mt-2.5 flex items-center gap-1">
                {g.people.slice(0, 3).map((p) => (
                  <UserAvatar key={p.id} name={p.name} src={p.photo} size="sm" />
                ))}
                {g.people.length > 3 && <span className="tabular ml-2 text-meta font-semibold text-ink-2">+{g.people.length - 3}</span>}
              </div>
            ) : g.note ? null : (
              <p className="mt-2.5 text-meta text-ink-2">Nobody right now.</p>
            )}
            {/* An empty group with a note ("2 people start later today") says only the note: "Nobody right now" beside it reads as a contradiction. */}
            {g.note && <p className={cn("line-clamp-2 text-meta text-ink-2", g.people.length > 0 ? "mt-2" : "mt-2.5")}>{g.note}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export async function ManagerHero({ actor, now }: { actor: Actor; now: Date }) {
  const [inbox, team] = await Promise.all([settle(() => getInbox(actor)), can(actor, "attendance.team.read") ? settle(() => getWorkingNow(actor, {}, now)) : null]);
  const tz = actor.timezone;
  const region = await loadRegion();
  const waiting = inbox ?? [];
  const oldest = waiting.length ? [...waiting].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())[0] : null;

  let footer: ReactNode = undefined;
  if (team && team.length > 0) {
    const photo = (id: string | null) => (id ? `/api/files/${id}/avatar` : null);
    const pick = (rows: typeof team) => rows.map((r) => ({ id: r.employeeId, name: r.name, photo: photo(r.photoFileId) }));
    // Night (22:00–06:00) in the person's own zone, for people in a zone other than the viewer's.
    const night = (tzone: string) => tzone !== tz && (hourIn(now, tzone) >= 22 || hourIn(now, tzone) < 6);
    // The same exclusive buckets as Working now (L5): one person, one bucket, one count.
    const b = bucketRows(team, now);
    const working = b.working;
    const onBreak = b.on_break;
    const notIn = b.not_in;
    const nightAway = [...b.later, ...b.off, ...b.day_off].filter((r) => night(r.timezone));
    const nightZones = [...new Set(nightAway.map((r) => r.timezone))];
    const groups: Group[] = [
      { key: "working", title: "Working", people: pick(working), mark: <span aria-hidden className="size-2.5 rounded-full bg-ok-solid" /> },
      {
        key: "break",
        title: "On a break",
        people: pick(onBreak),
        note: onBreak.length ? onBreak.slice(0, 2).map((r) => `${r.name.split(" ")[0]}: ${r.breakKind ? BREAK_LABELS[r.breakKind].toLowerCase() : "break"}`).join(" · ") : undefined,
        mark: <Coffee aria-hidden className="size-4 text-wait-solid" />,
      },
      {
        key: "not-in",
        title: "Not in yet",
        people: pick(notIn),
        note: notIn[0]?.shiftStart ? `${notIn[0].employeeId === actor.employeeId ? "Your" : `${notIn[0].name.split(" ")[0]}’s`} shift started at ${fmtClock(notIn[0].shiftStart, tz)}.` : b.later.length ? `${b.later.length === 1 ? "1 person starts" : `${b.later.length} people start`} later today.` : undefined,
        mark: <span aria-hidden className="size-2.5 rounded-full shadow-[inset_0_0_0_2px_var(--neutral-solid)]" />,
      },
    ];
    if (nightAway.length) groups.push({ key: "night", title: nightZones.length === 1 ? `Night in ${cityOf(nightZones[0])}` : "Night where they are", people: pick(nightAway), note: "Messages wait until their morning.", mark: <Moon aria-hidden className="size-4 text-a-indigo" /> });
    footer = <TeamBoard groups={groups} />;
  }

  // Owner and finance approvers: a payroll that waits on them comes first (SURFACE-GUIDE §3.4).
  const payroll = can(actor, "payroll.approve") || can(actor, "payroll.disburse") ? await settle(() => payrollWaitingOn(actor)) : null;
  if (payroll) {
    return (
      <HeroPanel
        label="Payroll waiting for you"
        icon={Banknote}
        hue="lime"
        sentence={payroll.sentence}
        support={payroll.support ?? twoZones(now, tz, otherOfficeZone(tz, region))}
        action={
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild size="lg" className="h-12 px-6 text-body">
              <Link href={`/payroll/runs/${payroll.runId}`}>
                {payroll.cta} <ArrowRight data-icon="inline-end" aria-hidden />
              </Link>
            </Button>
            {/* Requests still wait: the payroll goes first, but they are never hidden (Home skips them below). */}
            {waiting.length > 0 && (
              <Button asChild variant="outline" size="lg" className="h-12 px-5 text-body">
                <Link href="/approvals">{waiting.length === 1 ? "Review 1 request" : `Review ${waiting.length} requests`}</Link>
              </Button>
            )}
          </div>
        }
        footer={footer}
      />
    );
  }

  if (oldest) {
    const n = waiting.length;
    // The two oldest requests are decided right here, with their context (dates, balance after,
    // who else is out); the rest wait in the Inbox. The count lives in the sentence only (R2).
    const first = [...waiting].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()).slice(0, 2);
    return (
      <HeroPanel
        label="Requests waiting for you"
        icon={Inbox}
        hue="blue"
        sentence={n === 1 ? "1 request is waiting for you." : `${n} requests are waiting for you.`}
        support={
          <>
            {n > first.length ? (
              <>
                The oldest is <strong className="font-semibold text-ink">{oldest.requesterName}</strong>’s {oldest.typeLabel.toLowerCase()} from {relativeWhen(new Date(oldest.createdAt), now, tz)}.{" "}
              </>
            ) : null}
            Each request shows the dates, the balance after and who else is out.
          </>
        }
        action={
          <div className="flex flex-col gap-4">
            <DecisionRows actor={actor} items={first} now={now} />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button asChild size="lg" className="h-12 px-6 text-body">
                <Link href="/approvals">
                  {n > first.length ? `Review all ${n} requests` : "Open in Inbox"} <ArrowRight data-icon="inline-end" aria-hidden />
                </Link>
              </Button>
              <p className="text-meta text-ink-2">You can undo an approval for 8 seconds.</p>
            </div>
          </div>
        }
        footer={footer}
      />
    );
  }

  // Admins: the next person joining or leaving, when nothing waits for a decision.
  const moves = can(actor, "people.manage") ? await settle(() => listOpenChecklists(actor)) : null;
  const next = moves?.filter((c) => c.done < c.total).sort((a, b) => (a.anchorDate < b.anchorDate ? -1 : 1))[0];
  if (next) {
    const who = next.employeeName;
    const year = Number(new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: tz }).format(now));
    // A date already behind us reads "started Thu 15 Jan 2026" (with the year), never "starts".
    const today = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: tz }).format(now);
    const past = next.anchorDate.slice(0, 10) < today;
    const when = past ? `${isoListDay(next.anchorDate)} ${next.anchorDate.slice(0, 4)}` : isoListDay(next.anchorDate, year);
    const verb = next.kind === "onboarding" ? (past ? "started" : "starts") : past ? "left" : "leaves";
    return (
      <HeroPanel
        label="Joining and leaving"
        icon={UserRoundPlus}
        hue="pink"
        sentence={`${who} ${verb} ${when}. ${next.done} of ${next.total} ${next.kind === "onboarding" ? "onboarding" : "offboarding"} steps are done.`}
        support="Each step names who does it and when. Nothing else is waiting for your decision."
        action={
          <Button asChild size="lg" className="h-12 px-6 text-body">
            <Link href={`/people/${next.employeeId}?tab=checklists`}>
              Open checklist <ArrowRight data-icon="inline-end" aria-hidden />
            </Link>
          </Button>
        }
        footer={footer}
      />
    );
  }

  // The person who funds payroll from the base-currency side sees the day across both offices.
  const owner = can(actor, "payroll.disburse") && tz !== region.defaultTimezone && officeZones(region).length > 1;
  return (
    <HeroPanel
      label="Your team today"
      icon={owner ? Sun : Inbox}
      hue={owner ? "gold" : "blue"}
      sentence={owner ? "Nothing needs you today." : "Nothing is waiting for your decision."}
      support={owner ? twoZones(now, tz, otherOfficeZone(tz, region)) : team && team.length ? "Your team is set for today. New requests appear here first." : "New requests from your team appear here first."}
      footer={footer}
    />
  );
}

/** "It’s 9:40 PM Tue in New York, 8:10 AM Wed in Kolkata." (both offices from company settings, viewer first). */
function twoZones(now: Date, tz: string, other: string | null) {
  const at = (z: string) => `${fmtClock(now, z)} ${new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: z }).format(now)} in ${cityOf(z)}`;
  return other ? `It’s ${at(tz)}, ${at(other)}.` : `It’s ${at(tz)}.`;
}

/** A payroll run whose next step is the actor's: approve it (checker) or send the money (owner). */
async function payrollWaitingOn(actor: Actor): Promise<{ runId: string; sentence: string; support?: string; cta: string } | null> {
  const runs = await listRuns(actor);
  const month = (r: RunListRow) => r.periodLabel.split(" ")[0];
  const review = runs.find((r) => r.status === "in_review");
  if (review && can(actor, "payroll.approve") && review.preparedByName !== actor.name) {
    return { runId: review.id, sentence: `${month(review)} payroll is ready for your approval.`, cta: "Review payroll" };
  }
  const approved = runs.find((r) => r.status === "approved");
  if (approved && can(actor, "payroll.disburse")) {
    return {
      runId: approved.id,
      sentence: `${month(approved)} payroll is approved. The money is yours to send.`,
      support: `${approved.employees} people · take-home ${fmtMoneyCode(approved.net)}. Record the transfer when it leaves your bank.`,
      cta: "Open payroll",
    };
  }
  return null;
}

/** Which hero a person gets: decisions for leads and managers, the day for everyone else. */
export function heroKind(actor: Actor): "employee" | "manager" {
  return actor.role !== "employee" && (can(actor, "leave.approve") || can(actor, "attendance.team.read")) ? "manager" : "employee";
}

/** Loading shape: a sentence and a button, no layout shift. */
export function HeroSkeleton() {
  return (
    <div aria-hidden className="kw-hero p-5 md:p-7">
      <div className="flex flex-col gap-4 sm:flex-row sm:gap-5">
        <span className="kw-bar size-12 rounded-[var(--r-tile)]" />
        <span className="flex flex-1 flex-col gap-3 pt-1">
          <span className="kw-bar h-6 w-3/4 max-w-md" />
          <span className="kw-bar h-4 w-1/2 max-w-sm" />
          <span className="kw-bar mt-3 h-12 w-40 rounded-[var(--r-control)]" />
        </span>
      </div>
    </div>
  );
}
