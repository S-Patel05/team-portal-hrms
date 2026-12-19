"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, EyeOff, Rocket, SkipForward, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { toastUndo } from "@/components/ui/sonner";
import { AreaTile } from "@/components/shell/area-tile";
import { useFinePointer } from "@/components/shell/use-media";
import { currentOwner } from "@/components/shell/getting-started";
import { cn } from "@/lib/utils";
import { useAction } from "@/modules/org/components/form-bits";
import { useHoldWelcomeOffer } from "@/modules/tour/store";
import { updateWelcomeAction } from "../actions";
import { LAUNCH_HIDDEN_COOKIE, LAUNCH_STEP_BY_ID, minutesLabel, type LaunchStepId, type LaunchStepState } from "../steps";
import { WELCOME_STEPS, summarizeWelcome, type WelcomeFacts, type WelcomeStepId } from "../welcome-steps";
import { APP_NAME } from "@/config/brand";

/** The cookie holds the employee id of the person who hid the card (a shared browser hides it for them only). */
function setLaunchHidden(hidden: boolean) {
  const me = currentOwner() ?? "1";
  document.cookie = hidden ? `${LAUNCH_HIDDEN_COOKIE}=${encodeURIComponent(me)}; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax` : `${LAUNCH_HIDDEN_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * Home, Super Admins only: "Launch the portal" until every setup step is done or skipped. Shows
 * the progress, the next three steps and one way in. "Hide from Home" hides it for 30 days (Undo);
 * Admin → Launch always has the full list.
 */
export function LaunchHomeCard({ done, skipped, total, minutesLeft, upcoming }: { done: number; skipped: number; total: number; minutesLeft: number; upcoming: { id: LaunchStepId; number: number; state: LaunchStepState }[] }) {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  const next = upcoming[0];
  return (
    <section aria-labelledby="launch-card-title" className="slab overflow-hidden">
      <div className="flex flex-col gap-4 px-5 pt-5 pb-4 md:flex-row md:items-start md:px-6">
        <AreaTile icon={Rocket} hue="gold" size="lg" />
        <div className="min-w-0 flex-1">
          <h2 id="launch-card-title" className="kw-sub text-ink">
            Launch the portal
          </h2>
          <p className="mt-1 text-body text-ink-2">
            {done === 0 ? (
              <>Set up your company in {total} short steps. Each step ticks itself when it is done.</>
            ) : (
              <>
                <span className="tabular font-semibold text-ink">
                  {done} of {total}
                </span>{" "}
                steps done{skipped ? `, ${skipped} skipped` : ""}. {minutesLabel(minutesLeft)} left.
              </>
            )}
          </p>
          <Progress value={((done + skipped) / total) * 100} aria-label={`${done} of ${total} setup steps done`} className="mt-3" />
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 md:flex-col md:items-end">
          <Button asChild variant="tonal">
            <Link href="/setup">
              {done === 0 ? "Start setup" : "Continue setup"} <ArrowRight aria-hidden />
            </Link>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setLaunchHidden(true);
              setHidden(true);
              toastUndo("Launch card hidden", {
                description: "Find it any time under Admin, Launch the portal.",
                onUndo: () => {
                  setLaunchHidden(false);
                  setHidden(false);
                },
              });
            }}
          >
            <EyeOff aria-hidden /> Hide from Home
          </Button>
        </div>
      </div>
      {upcoming.length > 0 && (
        <ol className="border-t border-line px-2 py-1.5 md:px-3" aria-label="Next steps">
          {upcoming.map((s) => {
            const def = LAUNCH_STEP_BY_ID[s.id];
            return (
              <li key={s.id}>
                <Link href={`/setup#launch-step-${s.id}`} className="kw-control flex min-h-12 items-center gap-3 rounded-[var(--r-control)] px-3 py-2 fine:hover:bg-raised">
                  <span aria-hidden className="tabular grid size-7 shrink-0 place-items-center rounded-full border-[1.5px] border-dashed border-line-control text-meta font-bold text-ink-2">
                    {s.number}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block text-ui font-semibold text-ink", s.id === next?.id && "text-ink")}>{def.title}</span>
                    <span className="block text-cell text-ink-2">About {def.minutes} minutes</span>
                  </span>
                  <ArrowRight aria-hidden className="size-4 shrink-0 text-ink-3" />
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/**
 * Home, everyone except Super Admins: "Welcome to the portal" until the first sign-in steps are done or
 * hidden. The steps themselves live on /welcome.
 */
export function WelcomeHomeCard({ firstName, facts, done: initialDone, skipped = [] }: { firstName: string; facts: WelcomeFacts; done: WelcomeStepId[]; skipped?: WelcomeStepId[] }) {
  const keyboard = useFinePointer();
  const [hidden, setHidden] = useState(false);
  const save = useAction();
  const summary = summarizeWelcome(facts, initialDone, { keyboard, skipped });
  // While this card is up it owns "Take the tour": the floating tour offer stays away (one onboarding surface).
  useHoldWelcomeOffer(!hidden && !summary.finished);
  if (hidden || summary.finished) return null;
  const minutes = WELCOME_STEPS.filter((s) => summary.steps.some((x) => x.id === s.id && !x.done && !x.skipped)).reduce((m, s) => m + s.minutes, 0);
  return (
    <section aria-labelledby="welcome-card-title" className="slab">
      <div className="flex flex-col gap-4 px-5 pt-5 pb-4 md:flex-row md:items-start md:px-6">
        <AreaTile icon={Sparkles} hue="teal" size="lg" />
        <div className="min-w-0 flex-1">
          <h2 id="welcome-card-title" className="kw-sub text-ink">
            Welcome to {APP_NAME}, {firstName}
          </h2>
          <p className="mt-1 text-body text-ink-2">
            {summary.done === 0 && summary.skipped === 0
              ? `${summary.total} short steps to get ready. About ${minutes} minutes.`
              : `${summary.done} of ${summary.total} steps done${summary.skipped ? `, ${summary.skipped} skipped` : ""}. About ${minutes} minutes left.`}
          </p>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Steps">
            {summary.steps.map((s) => {
              const def = WELCOME_STEPS.find((d) => d.id === s.id)!;
              return (
                <li key={s.id} className={cn("flex items-center gap-1.5 text-cell", s.done ? "text-ink-2 line-through decoration-line-strong" : s.skipped ? "text-ink-2" : "text-ink")}>
                  {s.done ? (
                    <Check aria-hidden className="size-3.5 text-ok" />
                  ) : s.skipped ? (
                    <SkipForward aria-hidden className="size-3.5 text-ink-3" />
                  ) : (
                    <span aria-hidden className="size-1.5 rounded-full bg-ink-3" />
                  )}
                  {def.title}
                  <span className="sr-only">{s.done ? " (done)" : s.skipped ? " (skipped for now)" : " (not done yet)"}</span>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 md:flex-col md:items-end">
          <Button asChild variant="tonal">
            <Link href="/welcome">
              {summary.done === 0 ? "Start" : "Continue"} <ArrowRight aria-hidden />
            </Link>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={save.pending}
            onClick={() => {
              setHidden(true);
              void save.run(() => updateWelcomeAction({ dismissed: true }), { refresh: false });
              toastUndo("Welcome steps hidden", {
                description: "Search for Welcome steps to open them again.",
                onUndo: () => {
                  setHidden(false);
                  void save.run(() => updateWelcomeAction({ dismissed: false }), { refresh: false });
                },
              });
            }}
          >
            <EyeOff aria-hidden /> Hide
          </Button>
        </div>
      </div>
    </section>
  );
}
