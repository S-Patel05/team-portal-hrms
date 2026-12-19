"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Bell, Check, ChevronDown, Compass, Download, Keyboard, Puzzle, RotateCcw, SkipForward, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { ShortcutKeys } from "@/components/shell/shortcut-keys";
import { openShortcuts } from "@/components/shell/shortcuts-dialog";
import { useFinePointer } from "@/components/shell/use-media";
import { useShortcutBindings } from "@/platform/shortcuts/context";
import { cn } from "@/lib/utils";
import { useAction } from "@/modules/org/components/form-bits";
import { PhotoUploader } from "@/modules/org/components/record-bits";
import { updateWelcomeAction } from "../actions";
import { startAppTour } from "../tour";
import { WELCOME_STEPS, summarizeWelcome, type WelcomeFacts, type WelcomeStepId } from "../welcome-steps";

export interface WelcomeProfileView {
  employeeId: string;
  name: string;
  designation: string;
  department: string;
  photoUrl: string | null;
  /** "US Eastern (America/New_York)" */
  zoneLabel: string;
  /** "3:10 PM in New York" */
  localNow: string;
}

const ICONS: Record<WelcomeStepId, typeof Bell> = { profile: UserRound, alerts: Bell, extension: Puzzle, shortcuts: Keyboard, tour: Compass };

function ShortcutLine({ id, label }: { id: string; label: string }) {
  const bindings = useShortcutBindings(id);
  return (
    <li className="flex min-h-11 items-center justify-between gap-4 border-t border-line py-2 first:border-t-0">
      <span className="text-ui text-ink">{label}</span>
      {bindings.length ? <ShortcutKeys bindings={bindings} max={1} className="text-ui" /> : <span className="text-cell text-ink-muted">Turned off</span>}
    </li>
  );
}

function Inline({
  id,
  profile,
  extensionZip,
  onDone,
  onSkip,
  pending,
}: {
  id: WelcomeStepId;
  profile: WelcomeProfileView;
  extensionZip: boolean;
  onDone: (label: string) => void;
  onSkip: () => void;
  pending: boolean;
}) {
  if (id === "profile") {
    return (
      <div className="grid gap-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <PhotoUploader employeeId={profile.employeeId} name={profile.name} src={profile.photoUrl} size="lg" />
          <dl className="grid min-w-0 gap-1 text-ui">
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-ink-2">Name colleagues see:</dt>
              <dd className="font-semibold text-ink">{profile.name}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-ink-2">Job:</dt>
              <dd className="text-ink">{[profile.designation, profile.department].filter(Boolean).join(", ") || "—"}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-ink-2">Time zone:</dt>
              <dd className="text-ink">
                {profile.zoneLabel} · {profile.localNow}
              </dd>
            </div>
          </dl>
        </div>
        {!profile.photoUrl && <p className="text-cell text-ink-2">Add a photo so colleagues know who they are talking to.</p>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={pending} onClick={() => onDone("Profile checked")}>
            <Check aria-hidden /> It looks right
          </Button>
          <Button asChild variant="outline">
            <Link href="/profile">Change my profile</Link>
          </Button>
        </div>
      </div>
    );
  }
  if (id === "alerts") {
    return (
      <div className="grid gap-3">
        <p className="text-ui text-ink-2">By default you get approvals, mentions and reminders in the portal and by email. On an iPhone, add the portal to your Home Screen first.</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/notifications?tab=preferences">Choose my alerts</Link>
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => onDone("Alerts kept as they are")}>
            Keep the defaults
          </Button>
        </div>
      </div>
    );
  }
  if (id === "extension") {
    return (
      <div className="grid gap-3">
        <ol className="grid list-decimal gap-1.5 pl-5 text-ui text-ink-2">
          <li>Look for the portal icon in your Chrome toolbar. Your admin may have added it for you.</li>
          <li>{extensionZip ? "If it is not there, download it below, or ask your admin." : "If it is not there, ask your admin to install it."}</li>
          <li>Open it and press Connect to the portal. Then press Connect on the page that opens.</li>
        </ol>
        <p className="text-cell text-ink-2">The extension never sees salaries, prices or legal names.</p>
        <div className="flex flex-wrap gap-2">
          {extensionZip && (
            <Button asChild variant="outline">
              <a href="/api/setup/extension" download>
                <Download aria-hidden /> Download
              </a>
            </Button>
          )}
          <Button asChild variant="outline">
            <Link href="/settings/devices">My connected browsers</Link>
          </Button>
          <Button variant="ghost" disabled={pending} onClick={onSkip}>
            <SkipForward aria-hidden /> Skip for now
          </Button>
        </div>
      </div>
    );
  }
  if (id === "shortcuts") {
    return (
      <div className="grid gap-3">
        <ul className="max-w-md" aria-label="Three shortcuts">
          <ShortcutLine id="general.palette" label="Search or run a command" />
          <ShortcutLine id="nav.inbox" label="Go to your Inbox" />
          <ShortcutLine id="general.shortcuts" label="See every shortcut" />
        </ul>
        <p className="text-cell text-ink-2">Shortcuts never fire while you type. Every shortcut also has a button.</p>
        <div className="flex flex-wrap gap-2">
          <Button disabled={pending} onClick={() => onDone("Shortcuts learned")}>
            <Check aria-hidden /> Got it
          </Button>
          <Button variant="outline" onClick={() => openShortcuts()}>
            See all shortcuts
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      <p className="text-ui text-ink-2">It shows where things are: Home, Inbox, your time, leave and pay. You can stop it at any time. This step ticks itself when you finish the tour.</p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={pending} onClick={() => startAppTour("welcome")}>
          <Compass aria-hidden /> Start the tour
        </Button>
        <Button variant="ghost" disabled={pending} onClick={onSkip}>
          <SkipForward aria-hidden /> Skip for now
        </Button>
      </div>
    </div>
  );
}

/**
 * Welcome steps (`/welcome`): the first sign-in onboarding for everyone except the people launching the
 * company. Five steps, one open at a time; each "Done" saves at once, and every step can be reopened.
 */
export function WelcomeSteps({
  facts,
  done,
  skipped = [],
  profile,
  extensionZip,
  firstName,
}: {
  facts: WelcomeFacts;
  done: WelcomeStepId[];
  skipped?: WelcomeStepId[];
  profile: WelcomeProfileView;
  extensionZip: boolean;
  firstName: string;
}) {
  const keyboard = useFinePointer();
  const summary = summarizeWelcome(facts, done, { keyboard, skipped });
  const [openId, setOpenId] = useState<WelcomeStepId | null>(summary.next);
  const save = useAction();
  type Mark = "done" | "skipped" | "clear";
  const mark = (step: WelcomeStepId, how: Mark, label: string) =>
    save.run(() => updateWelcomeAction(how === "skipped" ? { step, skipped: true } : { step, done: how === "done" }), {
      success: label,
      onSuccess: () => {
        if (how === "clear") return;
        const after = summarizeWelcome(
          facts,
          how === "done" ? [...done, step] : done.filter((d) => d !== step),
          { keyboard, skipped: how === "skipped" ? [...skipped, step] : skipped.filter((d) => d !== step) },
        );
        setOpenId(after.next);
      },
    });

  let body: ReactNode;
  if (summary.finished) {
    body = (
      <div className="px-5 py-6 md:px-6" role="status">
        <p className="kw-sub text-ink">You are ready, {firstName}.</p>
        <p className="mt-1 text-ui text-ink-2">Everything else is on Home. Help is in your profile menu if you need it.</p>
        <Button asChild className="mt-4">
          <Link href="/dashboard">
            Go to Home <ArrowRight aria-hidden />
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <section aria-labelledby="welcome-steps-title" className="slab kw-settle" style={{ "--i": 1 } as React.CSSProperties}>
      <div className="slab__head flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="welcome-steps-title" className="kw-sub text-ink">
            Your first steps
          </h2>
          <p className="text-ui text-ink-2">
            <span className="tabular font-semibold text-ink">
              {summary.done} of {summary.total}
            </span>{" "}
            done{summary.skipped ? `, ${summary.skipped} skipped` : ""}
          </p>
        </div>
        <Progress
          value={(summary.done / summary.total) * 100}
          aria-label={`${summary.done} of ${summary.total} steps done${summary.skipped ? `, ${summary.skipped} skipped` : ""}`}
        />
      </div>
      {body}
      <ol className="flex flex-col">
        {summary.steps.map((s, i) => {
          const def = WELCOME_STEPS.find((d) => d.id === s.id)!;
          const Icon = ICONS[s.id];
          const open = openId === s.id;
          const panel = `welcome-step-${s.id}`;
          return (
            <li key={s.id} className="border-t border-line">
              <h3 className="m-0">
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={panel}
                  onClick={() => setOpenId(open ? null : s.id)}
                  className="kw-control flex w-full items-center gap-3.5 px-4 py-3.5 text-left fine:hover:bg-raised md:px-5"
                >
                  <span
                    aria-hidden
                    className={cn(
                      "tabular grid size-8 shrink-0 place-items-center rounded-full text-meta font-bold",
                      s.done
                        ? "bg-ok-solid text-surface"
                        : s.skipped
                          ? "border-[1.5px] border-line-strong bg-raised text-ink-3"
                          : "border-[1.5px] border-dashed border-line-control text-ink-2",
                    )}
                  >
                    {s.done ? <Check className="size-4 stroke-[3]" /> : s.skipped ? <SkipForward className="size-3.5" /> : i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("flex items-center gap-2 text-body font-semibold", s.done ? "text-ink-2" : "text-ink")}>
                      <Icon aria-hidden className="hidden size-4 shrink-0 text-ink-3 sm:block" />
                      {def.title}
                      <span className="sr-only">{s.done ? " (done)" : s.skipped ? " (skipped for now)" : " (not done yet)"}</span>
                    </span>
                    <span className="mt-0.5 block text-ui font-normal text-ink-2">{s.skipped ? `Skipped for now. ${def.why}` : def.why}</span>
                  </span>
                  <span className="hidden shrink-0 text-meta text-ink-muted sm:inline">{def.minutes} min</span>
                  <ChevronDown aria-hidden className={cn("size-5 shrink-0 text-ink-3 transition-transform duration-(--dur-hover)", open && "rotate-180")} />
                </button>
              </h3>
              <div id={panel} role="region" aria-label={def.title} hidden={!open} className="px-4 pb-5 md:px-5 md:pl-[4.25rem]">
                <Inline
                  id={s.id}
                  profile={profile}
                  extensionZip={extensionZip}
                  pending={save.pending}
                  onDone={(label) => mark(s.id, "done", label)}
                  onSkip={() => mark(s.id, "skipped", "Skipped for now. It stays on this list.")}
                />
                {((s.done && done.includes(s.id)) || s.skipped) && (
                  <Button variant="ghost" size="sm" className="mt-3" disabled={save.pending} onClick={() => mark(s.id, "clear", "Step opened again")}>
                    <RotateCcw aria-hidden /> {s.skipped ? "Undo skip" : "Mark as not done"}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
