"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Check, ChevronDown, Clock3, Copy, Download, Lightbulb, MailCheck, RotateCcw, SkipForward, Upload, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { StatusBadge } from "@/components/shell/status-badge";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { cn } from "@/lib/utils";
import { useAction } from "@/modules/org/components/form-bits";
import { sendTestEmailAction } from "@/modules/settings/actions";
import { sendWelcomeEmailsAction, setLaunchStepAction } from "../actions";
import { LAUNCH_STEP_BY_ID, minutesLabel, type LaunchStepId, type LaunchStepState, type QuickSuggestion } from "../steps";

export interface HubStep {
  id: LaunchStepId;
  number: number;
  state: LaunchStepState;
  auto: boolean;
  status: string;
  /** Why "I checked this" cannot tick the step yet (null = it can). */
  confirmBlocked: string | null;
  canAct: boolean;
}

export interface HubInline {
  googleConfigured: boolean;
  googleRedirectUri: string;
  appOrigin: string;
  extensionZip: boolean;
  extensionIds: number;
  /** Active people (not you) who have not signed in yet. */
  welcomeWaiting: number;
  /** …of whom have never been sent a welcome email. */
  welcomeNever: number;
  emailSending: boolean;
  canManagePeople: boolean;
}

export interface HubSummary {
  done: number;
  skipped: number;
  total: number;
  next: LaunchStepId | null;
  finished: boolean;
  minutesLeft: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function StepMark({ number, state }: { number: number; state: LaunchStepState }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-full text-meta font-bold tabular",
        state === "done" && "bg-ok-solid text-surface",
        state === "skipped" && "border-[1.5px] border-line-strong bg-raised text-ink-3",
        state === "todo" && "border-[1.5px] border-dashed border-line-control text-ink-2",
      )}
    >
      {state === "done" ? <Check className="size-4 stroke-[3]" /> : state === "skipped" ? <SkipForward className="size-3.5" /> : number}
    </span>
  );
}

function CopyField({ label, value }: { label: string; value: string }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <span id={id} className="text-label text-ink-2">
        {label}
      </span>
      <div className="flex min-w-0 items-stretch gap-2">
        <code aria-labelledby={id} className="min-w-0 flex-1 overflow-x-auto rounded-[var(--r-control)] border border-line bg-slab-2 px-3 py-2 text-cell break-all text-ink">
          {value}
        </code>
        <Button
          variant="outline"
          size="sm"
          className="h-auto self-stretch"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              toast.success("Copied");
            } catch {
              toast.error("Couldn't copy. Select the text and copy it.");
            }
          }}
        >
          <Copy aria-hidden /> Copy
        </Button>
      </div>
    </div>
  );
}

function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="grid gap-2 text-ui text-ink-2">
      {items.map((t, i) => (
        <li key={i} className="flex gap-2.5">
          <span aria-hidden className="tabular mt-px grid size-5 shrink-0 place-items-center rounded-full bg-raised text-2xs font-bold text-ink-2">
            {i + 1}
          </span>
          <span className="min-w-0">{t}</span>
        </li>
      ))}
    </ol>
  );
}

/** The step-specific part of an open step: the inline form or the facts it needs. */
function StepInline({ id, inline, isNext }: { id: LaunchStepId; inline: HubInline; isNext: boolean }) {
  const test = useAction();
  const welcome = useAction();
  if (id === "people") {
    return (
      <div className="flex flex-wrap gap-2">
        <Button asChild variant={isNext ? "default" : "outline"}>
          <Link href="/setup/import">
            <Upload aria-hidden /> Import a roster
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/people/new">
            <UserPlus aria-hidden /> Add one person
          </Link>
        </Button>
      </div>
    );
  }
  if (id === "payroll") {
    return (
      <div className="grid gap-3">
        <p className="max-w-[62ch] text-ui text-ink-2">Add a salary for everyone on payroll (the Owner is not on payroll). Then open Payroll settings and check the slip’s signatory and footer.</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant={isNext ? "default" : "outline"}>
            <Link href="/payroll/compensation">Add salaries</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/payroll/settings">Payroll settings</Link>
          </Button>
        </div>
      </div>
    );
  }
  if (id === "email") {
    return (
      <div className="grid gap-3">
        {!inline.emailSending && (
          <p className="text-ui text-ink-2">
            To send real email, set <code className="rounded-xs bg-slab-2 px-1 text-cell text-ink">EMAIL_DRIVER</code> and the mail server details on the server, then restart it.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant={isNext ? "default" : "outline"}
            disabled={test.pending}
            onClick={() =>
              test.run(() => sendTestEmailAction({}), {
                success: (r) => (r.ok ? `Test email sent to ${r.to}` : null),
                onSuccess: (r) => {
                  if (!r.ok) toast.error(r.mode === "logged" ? "The email was written to the server log, not sent." : `The test email failed${r.reason ? `: ${r.reason}` : "."}`);
                },
              })
            }
          >
            <MailCheck aria-hidden /> {test.pending ? "Sending…" : "Send me a test email"}
          </Button>
          <Button asChild variant="outline">
            <Link href="/settings#email">Open email settings</Link>
          </Button>
        </div>
      </div>
    );
  }
  if (id === "google") {
    return (
      <div className="grid gap-4">
        <CopyField label="Authorised redirect URI" value={inline.googleRedirectUri} />
        <CopyField label="Authorised JavaScript origin" value={inline.appOrigin} />
        <Steps
          items={[
            <>Open Google Cloud console, then APIs and services, then Credentials.</>,
            <>Open the OAuth client the portal uses (its client ID is in the server settings).</>,
            <>Add both addresses above, exactly as shown, and press Save.</>,
            inline.googleConfigured ? <>Sign out of the portal and sign in again with Google. This step then ticks itself.</> : <>Put the client ID and secret on the server (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET) and restart it.</>,
          ]}
        />
      </div>
    );
  }
  if (id === "extension") {
    return (
      <div className="grid gap-4">
        <Steps
          items={[
            inline.extensionZip ? (
              <>Download the extension below, or publish it privately on the Chrome Web Store.</>
            ) : (
              <>
                Build the extension on the server with <code className="rounded-xs bg-slab-2 px-1 text-cell text-ink">pnpm ext:build</code>, or publish it on the Chrome Web Store.
              </>
            ),
            <>Install it for everyone: Google Admin, then Devices, Chrome, Apps and extensions. Choose Force install.</>,
            <>Put its extension ID in EXTENSION_IDS on the server{inline.extensionIds ? ` (${plural(inline.extensionIds, "ID")} allowed now)` : ""}.</>,
            <>Each person opens it from the toolbar and presses Connect to the portal.</>,
          ]}
        />
        <div className="flex flex-wrap gap-2">
          {inline.extensionZip && (
            <Button asChild variant={isNext ? "default" : "outline"}>
              <a href="/api/setup/extension" download>
                <Download aria-hidden /> Download the Chrome extension
              </a>
            </Button>
          )}
          <Button asChild variant="outline">
            <Link href="/settings/devices">Connected devices</Link>
          </Button>
        </div>
      </div>
    );
  }
  if (id === "golive") {
    const n = inline.welcomeWaiting;
    return (
      <div className="grid gap-3">
        <p className="text-ui text-ink-2">
          {n === 0
            ? "Everyone has signed in, or there is no one to invite yet."
            : `${plural(n, "person", "people")} ${n === 1 ? "has" : "have"} not signed in yet${inline.welcomeNever < n ? `. ${inline.welcomeNever} never got a welcome email` : ""}.`}
        </p>
        {inline.canManagePeople && n > 0 && (
          <ConfirmDialog
            title={`Send ${plural(n, "welcome email")}?`}
            description={`Each person gets an email with the sign-in link and an Inbox message. If email is off, only the Inbox message is created. You can send again tomorrow.`}
            confirmLabel={`Send ${plural(n, "email")}`}
            cancelLabel="Not now"
            onConfirm={async () => {
              const r = await welcome.run(() => sendWelcomeEmailsAction({}), { success: (d) => `${plural(d.sent, "welcome")} sent` });
              return r !== null;
            }}
            trigger={
              <Button variant={isNext ? "default" : "outline"} className="justify-self-start">
                <MailCheck aria-hidden /> Send welcome emails
              </Button>
            }
          />
        )}
      </div>
    );
  }
  return null;
}

function StepRow({ step, inline, open, onToggle, onFinished, isNext }: { step: HubStep; inline: HubInline; open: boolean; onToggle: () => void; onFinished: () => void; isNext: boolean }) {
  const def = LAUNCH_STEP_BY_ID[step.id];
  const panelId = `launch-step-${step.id}`;
  const save = useAction();
  const choose = (choice: "skipped" | "confirmed" | "clear", success: string) =>
    save.run(() => setLaunchStepAction({ stepId: step.id, choice }), { success, onSuccess: () => choice !== "clear" && onFinished() });
  const hasInline = ["people", "payroll", "email", "google", "extension", "golive"].includes(step.id);
  return (
    <li className={cn("border-t border-line first:border-t-0", isNext && open && "bg-[color-mix(in_oklab,var(--surface),var(--action-tint)_35%)]")}>
      <h3 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className="kw-control flex w-full items-start gap-3.5 px-4 py-3.5 text-left transition-colors duration-(--dur-hover) fine:hover:bg-raised md:px-5"
        >
          <StepMark number={step.number} state={step.state} />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className={cn("text-body font-semibold", step.state === "done" ? "text-ink-2" : "text-ink")}>{def.title}</span>
              {step.state === "done" && (
                <StatusBadge tone="ok" size="sm">
                  Done
                </StatusBadge>
              )}
              {step.state === "skipped" && (
                <StatusBadge tone="neutral" size="sm">
                  Skipped
                </StatusBadge>
              )}
              {isNext && (
                <StatusBadge tone="info" size="sm">
                  Next
                </StatusBadge>
              )}
            </span>
            <span className="mt-0.5 block text-ui font-normal text-ink-2">{step.status}</span>
          </span>
          <span className="mt-1 hidden shrink-0 items-center gap-1 text-meta text-ink-muted sm:inline-flex">
            <Clock3 aria-hidden className="size-3.5" />
            {def.minutes} min
          </span>
          <ChevronDown aria-hidden className={cn("mt-1 size-5 shrink-0 text-ink-3 transition-transform duration-(--dur-hover)", open && "rotate-180")} />
        </button>
      </h3>
      <div id={panelId} role="region" aria-label={def.title} hidden={!open} className="px-4 pb-5 md:px-5 md:pl-[4.25rem]">
        <p className="max-w-[62ch] text-ui text-ink-2">
          <span className="font-semibold text-ink">Why it matters: </span>
          {def.why}
        </p>
        <p className="mt-1 text-meta text-ink-muted sm:hidden">About {def.minutes} minutes</p>
        {!step.canAct ? (
          <p className="mt-3 text-ui text-ink-2">A Super Admin does this step. It ticks itself when it is done.</p>
        ) : (
          <div className="mt-4 grid gap-4">
            {hasInline && <StepInline id={step.id} inline={inline} isNext={isNext} />}
            <div className="flex flex-wrap items-center gap-2">
              {!hasInline && (
                <Button asChild variant={isNext ? "default" : "outline"}>
                  <Link href={def.href}>
                    {def.hrefLabel} <ArrowRight aria-hidden />
                  </Link>
                </Button>
              )}
              {def.confirmable && step.state !== "done" && (
                <Button
                  variant="tonal"
                  disabled={save.pending || Boolean(step.confirmBlocked)}
                  aria-describedby={step.confirmBlocked ? `${panelId}-blocked` : undefined}
                  onClick={() => choose("confirmed", "Step marked as checked")}
                >
                  <Check aria-hidden /> I checked this
                </Button>
              )}
              {def.confirmable && step.state !== "done" && step.confirmBlocked && (
                <p id={`${panelId}-blocked`} className="basis-full text-cell text-ink-2">
                  {step.confirmBlocked}
                </p>
              )}
              {def.confirmable && step.state === "done" && !step.auto && (
                <Button variant="ghost" disabled={save.pending} onClick={() => choose("clear", "Step opened again")}>
                  <RotateCcw aria-hidden /> Not checked yet
                </Button>
              )}
              {step.state === "todo" && (
                <Button variant="ghost" disabled={save.pending} onClick={() => choose("skipped", "Step skipped for now")}>
                  <SkipForward aria-hidden /> Skip for now
                </Button>
              )}
              {step.state === "skipped" && (
                <Button variant="ghost" disabled={save.pending} onClick={() => choose("clear", "Step back on the list")}>
                  <RotateCcw aria-hidden /> Put it back on the list
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * Launch the portal (`/setup`): the ordered steps with their state, one step open at a time (the
 * next one by default), and the quick launch suggestions beside them. Every step opens the real page
 * or has its small form inline; the data ticks it.
 */
export function LaunchHub({ steps, summary, suggestions, inline }: { steps: HubStep[]; summary: HubSummary; suggestions: QuickSuggestion[]; inline: HubInline }) {
  const [openId, setOpenId] = useState<LaunchStepId | null>(summary.next);
  const pct = Math.round(((summary.done + summary.skipped) / summary.total) * 100);
  const openStep = (id: LaunchStepId, smooth = true) => {
    setOpenId(id);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.setTimeout(() => document.getElementById(`launch-step-${id}`)?.closest("li")?.scrollIntoView({ block: "start", behavior: smooth && !reduce ? "smooth" : "auto" }), 30);
  };
  // Home links straight to a step (/setup#launch-step-holidays): open that one instead of the next.
  useEffect(() => {
    const onHash = () => {
      const m = /^#launch-step-([a-z]+)$/.exec(window.location.hash);
      if (m && steps.some((s) => s.id === m[1])) openStep(m[1] as LaunchStepId, false);
    };
    const t = window.setTimeout(onHash, 0);
    window.addEventListener("hashchange", onHash);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("hashchange", onHash);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
      <section aria-labelledby="launch-steps-title" className="slab kw-settle min-w-0" style={{ "--i": 1 } as React.CSSProperties}>
        <div className="slab__head flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="launch-steps-title" className="kw-sub text-ink">
              {plural(summary.total, "step")}, in this order
            </h2>
            <p className="text-ui text-ink-2">
              <span className="tabular font-semibold text-ink">
                {summary.done} of {summary.total}
              </span>{" "}
              done{summary.skipped ? `, ${summary.skipped} skipped` : ""}
            </p>
          </div>
          <Progress value={pct} aria-label={`${summary.done} of ${summary.total} steps done, ${summary.skipped} skipped`} />
        </div>
        <ol className="flex flex-col">
          {steps.map((s) => (
            <StepRow key={s.id} step={s} inline={inline} isNext={s.id === summary.next} open={openId === s.id}
              onToggle={() => setOpenId((cur) => (cur === s.id ? null : s.id))}
              onFinished={() => setOpenId(steps.find((x) => x.state === "todo" && x.id !== s.id)?.id ?? null)}
            />
          ))}
        </ol>
      </section>

      <aside className="flex min-w-0 flex-col gap-5 xl:sticky xl:top-20" aria-label="Quick launch">
        <section aria-labelledby="quick-launch-title" className="slab kw-settle" style={{ "--i": 2 } as React.CSSProperties}>
          <div className="slab__head">
            <h2 id="quick-launch-title" className="kw-sub flex items-center gap-2 text-ink">
              <Lightbulb aria-hidden className="size-4 text-a-gold" /> Quick launch suggestions
            </h2>
          </div>
          {suggestions.length === 0 ? (
            <p className="px-5 py-4 text-ui text-ink-2">Nothing to suggest. The important steps are done.</p>
          ) : (
            <ul className="flex flex-col">
              {suggestions.map((s) => (
                <li key={s.id} className="border-t border-line first:border-t-0">
                  <button type="button" onClick={() => openStep(s.step)} className="kw-control flex w-full items-start gap-3 px-5 py-3 text-left fine:hover:bg-raised">
                    <span className="min-w-0 flex-1 text-ui text-ink">{s.text}</span>
                    <span className="tabular shrink-0 text-meta font-semibold text-ink-2">{s.minutes} min</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="launch-left-title" className="slab kw-settle px-5 py-4" style={{ "--i": 3 } as React.CSSProperties}>
          <h2 id="launch-left-title" className="kw-sub text-ink">
            {summary.finished ? "Setup is finished" : minutesLabel(summary.minutesLeft) + " left"}
          </h2>
          <p className="mt-1 text-ui text-ink-2">
            {summary.finished
              ? "Every step is done or skipped. Skipped steps stay here, so you can come back to them."
              : "Your progress is saved for the whole company. Any Super Admin can continue where you stopped."}
          </p>
        </section>
      </aside>
    </div>
  );
}
