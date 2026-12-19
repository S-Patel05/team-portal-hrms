import { Suspense } from "react";
import { cookies } from "next/headers";
import { EmptyState } from "@/components/shell/empty-state";
import { GettingStartedCard } from "@/components/shell/getting-started-card";
import { GS_DAYS, gettingStartedFor, gsCookieName, parseGsCookie, type GettingStartedId } from "@/components/shell/getting-started";
import { ErrorBoundaryCard, WidgetLoading } from "./widget-boundary";
import { requirePageActor } from "@/platform/authz";
import { moduleWidgets } from "@/modules/widgets-registry";
import type { DashboardWidget } from "@/platform/dashboard";
import type { Actor } from "@/platform/authz/actor";
import { fmtLongDay, greetingFor } from "@/platform/time/display";
import { widgets as dashboardWidgets } from "@/modules/dashboards/widgets";
import { ROLE_HOME, availableViews, composeView, resolveView, VIEW_DEFS } from "@/modules/dashboards/views";
import { AttentionLedger, AttentionLedgerSkeleton } from "@/modules/dashboards/components/attention";
import { EmployeeHero, employeeHeroFacts, employeeHeroKind, heroKind, HeroSkeleton, ManagerHero, type EmployeeHeroKind } from "@/modules/dashboards/components/hero";
import { HeaderQuickActions, QuickActionGrid, quickActionsFor } from "@/modules/dashboards/components/quick-actions";
import { ViewTabs } from "@/modules/dashboards/components/view-tabs";
import { gettingStartedDone } from "@/modules/dashboards/getting-started-facts";
import { WhatChangedCard } from "@/modules/dashboards/components/what-changed";
import { WHAT_CHANGED_COOKIE } from "@/modules/dashboards/home-cookies";
import { foundationWidgets } from "./foundation-widgets";
import { cache } from "react";
import { hasMemberOnboarding, launchCardSummary, welcomeCardState } from "@/modules/settings/launch/service";
import { LaunchHomeCard, WelcomeHomeCard } from "@/modules/settings/launch/components/home-cards";
import { LAUNCH_HIDDEN_COOKIE } from "@/modules/settings/launch/steps";
import { workFirstName } from "@/modules/org/names";

/** One read per request: the Launch card (Super Admins) or the Welcome card (everyone else). */
const onboardingFor = cache(async (actor: Actor) => {
  if (actor.role === "super_admin") return { launch: await launchCardSummary(actor), welcome: null, hadWelcome: false };
  const [welcome, hadWelcome] = await Promise.all([welcomeCardState(actor), hasMemberOnboarding(actor)]);
  return { launch: null, welcome, hadWelcome };
});

/**
 * Launch the portal (Super Admins, until setup is finished) or Welcome to the portal (everyone else,
 * until their first steps are done). Streams; never blocks Home.
 */
async function OnboardingCard({ actor, launchHidden }: { actor: Actor; launchHidden: boolean }) {
  const { launch, welcome } = await onboardingFor(actor);
  if (launch && !launchHidden) {
    const upcoming = launch.steps.filter((s) => s.state === "todo").slice(0, 3);
    return <LaunchHomeCard done={launch.done} skipped={launch.skipped} total={launch.total} minutesLeft={launch.minutesLeft} upcoming={upcoming} />;
  }
  if (welcome) return <WelcomeHomeCard firstName={workFirstName({ firstName: "", lastName: "", displayName: actor.name })} facts={welcome.facts} done={welcome.done} skipped={welcome.skipped} />;
  return null;
}

/**
 * One onboarding surface on Home. Getting started waits until the launch steps are done, and never
 * shows for someone who has (or had) the welcome steps: those replace it. It stays in Help.
 */
async function GettingStartedSlot({ actor, children }: { actor: Actor; children: React.ReactNode }) {
  const { launch, welcome, hadWelcome } = await onboardingFor(actor);
  return launch || welcome || hadWelcome ? null : <>{children}</>;
}

export const metadata = { title: "Home" };

function visible(actor: Actor, w: DashboardWidget) {
  if (w.permission && !actor.permissions.has(w.permission)) return false;
  if (w.roles && !w.roles.includes(actor.role)) return false;
  return true;
}

/** Widgets whose facts the hero already states (DIRECTION-V3 R2 "say it once"). */
const SAID_BY_HERO: Record<"employee" | "manager", string[]> = {
  employee: ["attendance.today"],
  manager: ["attendance.working-now", "dashboards.approvals"],
};

async function WidgetSlot({ widget, actor }: { widget: DashboardWidget; actor: Actor }) {
  return <>{await widget.render({ actor })}</>;
}

/**
 * One card on Home, isolated so one module cannot break the day. `heroNow` (employees on their home
 * view) hides cards the hero is already saying (R2 "say it once").
 */
function Slot({ widget, actor, heroNow }: { widget: DashboardWidget; actor: Actor; heroNow?: Date }) {
  const hero = heroNow ? HIDDEN_WHEN_HERO_SAYS[widget.id] : undefined;
  const card = <WidgetSlot widget={widget} actor={actor} />;
  return (
    <div className="min-w-0 empty:hidden" data-widget={widget.id}>
      <ErrorBoundaryCard title={widget.title}>
        <Suspense fallback={<WidgetLoading title={widget.title} size={widget.size} />}>
          {hero && heroNow ? (
            <UnlessHeroSays actor={actor} now={heroNow} hero={hero}>
              {card}
            </UnlessHeroSays>
          ) : (
            card
          )}
        </Suspense>
      </ErrorBoundaryCard>
    </div>
  );
}

/** Cards that repeat the employee hero when it is in a given state (R2): the hero already says it. */
const HIDDEN_WHEN_HERO_SAYS: Record<string, EmployeeHeroKind> = {
  "payroll.my-latest-slip": "salary",
  "eod.today": "report",
};

/** Renders the card unless the employee hero is already saying the same thing. Streams; never blocks the page. */
async function UnlessHeroSays({ actor, now, hero, children }: { actor: Actor; now: Date; hero: EmployeeHeroKind; children: React.ReactNode }) {
  const kind = employeeHeroKind(await employeeHeroFacts(actor, now), now);
  return kind === hero ? null : <>{children}</>;
}

/** The attention list without what the hero already says (the approvals count, the slip, the report). */
async function HomeAttention({ actor, now, kind }: { actor: Actor; now: Date; kind: "employee" | "manager" }) {
  let skip: string[] = [];
  if (kind === "manager") skip = ["approvals"];
  else {
    const hero = employeeHeroKind(await employeeHeroFacts(actor, now), now);
    if (hero === "salary") skip = ["slip-ack"];
    if (hero === "report") skip = ["eod-draft"];
  }
  return <AttentionLedger actor={actor} skip={skip} decider={kind === "manager"} />;
}

/**
 * Home (DIRECTION-V3 §3 Q6–Q8, SURFACE-GUIDE §3): the greeting from the local clock, then the hero (one
 * sentence about your situation, one action, your day as a route line or your team right now), then
 * Getting started for new people, then what needs your attention, then the role's cards in a 7:5 grid.
 * Phones: one column with a 2 × 2 grid of daily jobs under the hero. Fixed order for every role.
 */
export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const actor = await requirePageActor();
  const { view: requested } = await searchParams;
  const now = new Date();
  const kind = heroKind(actor);
  const views = availableViews(actor);
  const view = resolveView(actor, requested);
  const home = resolveView(actor, null) ?? ROLE_HOME[actor.role];
  const said = view === home ? SAID_BY_HERO[kind] : [];
  const heroNow = view === home && kind === "employee" ? now : undefined;
  const widgets = [...foundationWidgets, ...moduleWidgets, ...dashboardWidgets].filter((w) => visible(actor, w) && !said.includes(w.id));
  const { main, side } = view ? composeView(view, widgets) : { main: [], side: [] };
  const quick = quickActionsFor(actor, { decider: kind === "manager" });
  const permissions = [...actor.permissions.keys()];

  // Getting started: first 14 days or until done, unless hidden (cookie, so it never flashes).
  const jar = await cookies();
  const gs = parseGsCookie(jar.get(gsCookieName(actor.employeeId))?.value);
  const gsShown = !gs || (!gs.hidden && now.getTime() - gs.first <= GS_DAYS * 86_400_000);
  // Items tick themselves from what the person really did (first clock-in, report, decision …).
  const seenWhatChanged = !!jar.get(WHAT_CHANGED_COOKIE);
  const serverDone: GettingStartedId[] = gsShown || !seenWhatChanged ? await gettingStartedDone(actor).catch(() => []) : [];
  // The one-time "What changed" card (D5) is for people who used the portal before this design; someone
  // brand new has nothing that changed, so Getting started speaks alone.
  const usedBefore = serverDone.some((id) => id === "clock-in" || id === "first-report" || id === "first-decision");
  const whatChanged = !seenWhatChanged && usedBefore;

  return (
    <div className="mx-auto flex max-w-(--content-max) flex-col gap-5 lg:gap-7">
      <header className="flex items-end justify-between gap-4 pt-1">
        <div className="min-w-0">
          <h1 className="kw-greeting text-ink">{greetingFor(actor.name.split(" ")[0]!, now, actor.timezone)}</h1>
          <p className="mt-1.5 text-body text-ink-2">{fmtLongDay(now, actor.timezone)}</p>
        </div>
        <HeaderQuickActions items={quick} />
      </header>

      <div data-tour="home.hero" className="min-w-0">
        <Suspense fallback={<HeroSkeleton />}>{kind === "manager" ? <ManagerHero actor={actor} now={now} /> : <EmployeeHero actor={actor} now={now} />}</Suspense>
      </div>

      <QuickActionGrid items={quick} className="lg:hidden" />

      {view === home && (
        <Suspense fallback={null}>
          <OnboardingCard actor={actor} launchHidden={jar.get(LAUNCH_HIDDEN_COOKIE)?.value === actor.employeeId} />
        </Suspense>
      )}

      {views.length > 1 && view && (
        <div data-tour="home.views" className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
          <span className="text-label text-ink-2">Show</span>
          <ViewTabs views={views} current={view} home={home} />
          <span className="text-ui font-normal text-ink-2 sm:ml-1">{VIEW_DEFS[view].purpose}</span>
        </div>
      )}

      {view ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start lg:gap-6">
          <div className="flex min-w-0 flex-col gap-5 lg:col-span-7 lg:gap-6">
            {view === home && (
              <div data-tour="home.attention" className="min-w-0">
                <Suspense fallback={<AttentionLedgerSkeleton />}>
                  <HomeAttention actor={actor} now={now} kind={kind} />
                </Suspense>
              </div>
            )}
            {main.map((w) => (
              <Slot key={w.id} widget={w} actor={actor} heroNow={heroNow} />
            ))}
          </div>
          <div className="flex min-w-0 flex-col gap-5 lg:col-span-5 lg:gap-6">
            {side.map((w) => (
              <Slot key={w.id} widget={w} actor={actor} heroNow={heroNow} />
            ))}
          </div>
        </div>
      ) : (
        <EmptyState piece="stem" title="Nothing to show here yet." description="Ask an admin to check your role. Your Inbox and profile are in the menu." />
      )}

      {/* Onboarding comes after what needs you (Home layout finding): the hero, attention and team sections stay above the fold. */}
      {whatChanged && <WhatChangedCard />}

      {gsShown && (
        <Suspense fallback={null}>
          <GettingStartedSlot actor={actor}>
            <GettingStartedCard items={gettingStartedFor(actor.role, permissions)} serverDone={serverDone} initial={gs} />
          </GettingStartedSlot>
        </Suspense>
      )}
    </div>
  );
}
