"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Ban, Check, CircleCheck, CircleX, Laptop, Puzzle, ShieldCheck, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { UserAvatar } from "@/components/shell/user-avatar";
import { cn } from "@/lib/utils";
import { authClient } from "@/platform/auth/client";
import { connectExtensionAction, connectStatusAction } from "../actions";

/** The slice of `chrome.runtime` a web page sees when an extension lists it in `externally_connectable`. */
type PageRuntime = {
  sendMessage?: (extensionId: string, message: unknown, callback: (response: unknown) => void) => void;
  lastError?: { message?: string } | undefined;
};

function pageRuntime(): PageRuntime | null {
  const c = (globalThis as { chrome?: { runtime?: PageRuntime } }).chrome;
  return c?.runtime?.sendMessage ? c.runtime : null;
}

type Reply = { ok: boolean; error?: string } | "unreachable" | "no_reply";

/** Hand a message to the extension. "unreachable": not installed, off, or not this extension id. */
function sendToExtension(extensionId: string, message: unknown, timeoutMs = 8000): Promise<Reply> {
  const runtime = pageRuntime();
  if (!runtime?.sendMessage) return Promise.resolve("unreachable");
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve("no_reply"), timeoutMs);
    try {
      runtime.sendMessage!(extensionId, message, (response) => {
        clearTimeout(timer);
        const err = runtime.lastError?.message ?? "";
        if (err) return resolve(/port closed/i.test(err) ? "no_reply" : "unreachable");
        if (response && typeof response === "object" && "ok" in response) {
          const r = response as { ok: unknown; error?: unknown };
          return resolve({ ok: r.ok === true, error: typeof r.error === "string" ? r.error.slice(0, 200) : undefined });
        }
        resolve("no_reply");
      });
    } catch {
      clearTimeout(timer);
      resolve("unreachable");
    }
  });
}

/**
 * Rendered on the Connect page's problem screens (incomplete link, extension not allowed, "view
 * as"): tells the extension that opened the page why it cannot connect, so its panel stops
 * waiting on "Finish in the new tab" and shows the reason. Renders nothing.
 */
export function NotifyExtensionProblem({ extensionId, state, reason }: { extensionId: string; state: string; reason: string }) {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    void sendToExtension(extensionId, { type: "kw.connect.cancelled", state, reason: reason.slice(0, 300) }, 2000);
  }, [extensionId, state, reason]);
  return null;
}

/**
 * Connect needs a recent sign-in (`CONNECT_FRESH_SIGN_IN_MS`): a session cookie alone, which may
 * have been copied, is not enough to hand out a 90-day browser connection. Signing out first also
 * ends that older session; sign-in brings the person straight back to this Connect page.
 */
export function ReauthCard({ next, person }: { next: string; person: { name: string; email: string; image: string | null } }) {
  const [busy, setBusy] = useState(false);
  const signInAgain = async () => {
    setBusy(true);
    try {
      await authClient.signOut();
    } finally {
      // Full navigation: the session changed, so nothing cached may be reused.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/sign-in?next=${encodeURIComponent(next)}`);
    }
  };
  return (
    <div className="kw-settle slab p-6 md:p-8" style={{ "--i": 0 } as React.CSSProperties}>
      <span className="grid size-12 place-items-center rounded-full bg-signal-soft text-signal-text">
        <ShieldCheck className="size-6" aria-hidden />
      </span>
      <h1 className="kw-display mt-4 text-ink">Sign in again to connect</h1>
      <p className="mt-2 text-body text-ink-muted">
        Connecting a browser gives it access to your account for up to 90 days, so the portal checks it’s really you first. You’ll come straight back here.
      </p>
      <div className="mt-5 flex items-center gap-3 rounded-[12px] border border-line bg-slab-2 px-4 py-3">
        <UserAvatar name={person.name} src={person.image} size="md" />
        <div className="min-w-0">
          <p className="truncate text-ui font-semibold text-ink">{person.name}</p>
          <p className="truncate text-cell text-ink-muted">{person.email}</p>
        </div>
      </div>
      <div className="mt-6">
        <Button variant="node" size="lg" className="w-full" aria-disabled={busy || undefined} onClick={() => !busy && void signInAgain()}>
          {busy && <Spinner data-icon="inline-start" />}
          Sign in again
        </Button>
      </div>
    </div>
  );
}

type Phase =
  | { kind: "ready" }
  | { kind: "working"; step: "approving" | "finishing" }
  | { kind: "connected" }
  | { kind: "cancelled" }
  | { kind: "unreachable" }
  | { kind: "error"; message: string };

export interface ConnectCardProps {
  extensionId: string;
  challenge: string;
  state: string;
  device: string | null;
  scope: string | null;
  deviceLabel: string;
  scopeLines: string[];
  person: { name: string; email: string; image: string | null };
  /** The extension asking is the development build (its id is public, so anyone can claim it). */
  developmentBuild?: boolean;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One-click Connect for the Chrome extension (EXT-01). The person is already signed in with
 * Google; pressing Connect mints a one-time code bound to the extension's PKCE challenge and
 * hands it to that extension only. The page then waits until the server sees the extension
 * holding its tokens, so "Connected" is never claimed early.
 */
export function ConnectCard(props: ConnectCardProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "ready" });
  const headingRef = useRef<HTMLHeadingElement>(null);
  const settled = phase.kind !== "ready" && phase.kind !== "working";

  useEffect(() => {
    if (settled) headingRef.current?.focus();
  }, [settled, phase.kind]);

  const connect = async () => {
    setPhase({ kind: "working", step: "approving" });
    if (!pageRuntime()) {
      setPhase({ kind: "unreachable" });
      return;
    }
    const r = await connectExtensionAction({ extensionId: props.extensionId, challenge: props.challenge, device: props.device, scope: props.scope });
    if (!r.ok) {
      setPhase({ kind: "error", message: r.error.message });
      return;
    }
    setPhase({ kind: "working", step: "finishing" });
    const reply = await sendToExtension(props.extensionId, { type: "kw.connect", code: r.data.code, state: props.state });
    if (reply === "unreachable") {
      setPhase({ kind: "unreachable" });
      return;
    }
    if (typeof reply === "object" && !reply.ok) {
      setPhase({ kind: "error", message: reply.error || "The extension couldn’t finish connecting. Press Connect in the extension again." });
      return;
    }
    // Confirm with the server: connected only once the extension has swapped the code for tokens.
    for (let i = 0; i < 20; i += 1) {
      const s = await connectStatusAction({ code: r.data.code });
      if (s.ok && s.data.state === "connected") {
        setPhase({ kind: "connected" });
        return;
      }
      if (s.ok && (s.data.state === "failed" || s.data.state === "expired")) break;
      await wait(i < 5 ? 500 : 1000);
    }
    setPhase({ kind: "error", message: "The extension didn’t finish connecting. Open the extension from the browser toolbar and press Connect again." });
  };

  const cancel = async () => {
    setPhase({ kind: "cancelled" });
    await sendToExtension(props.extensionId, { type: "kw.connect.cancelled", state: props.state }, 2000);
  };

  if (phase.kind === "connected") {
    return (
      <Result tone="ok" icon={CircleCheck} headingRef={headingRef} title="Connected" body="The Chrome extension is ready in this browser. You can close this tab.">
        <Button variant="outline" asChild>
          <Link href="/settings/devices">See connected devices</Link>
        </Button>
      </Result>
    );
  }
  if (phase.kind === "cancelled") {
    return <Result tone="neutral" icon={Ban} headingRef={headingRef} title="Not connected" body="Nothing was shared with the extension. You can close this tab." />;
  }
  if (phase.kind === "unreachable") {
    return (
      <Result
        tone="warn"
        icon={Puzzle}
        headingRef={headingRef}
        title="We can’t reach the extension"
        body="Make sure the Chrome extension is installed and turned on in this browser, then press Connect in the extension again."
      >
        <Button variant="node" onClick={() => void connect()}>
          Try again
        </Button>
      </Result>
    );
  }
  if (phase.kind === "error") {
    return (
      <Result tone="bad" icon={CircleX} headingRef={headingRef} title="Not connected" body={phase.message}>
        <Button variant="node" onClick={() => void connect()}>
          Try again
        </Button>
      </Result>
    );
  }

  const working = phase.kind === "working";
  return (
    <div className="kw-settle slab p-6 md:p-8" style={{ "--i": 0 } as React.CSSProperties}>
      <span className="grid size-12 place-items-center rounded-full bg-signal-soft text-signal-text">
        <Puzzle className="size-6" aria-hidden />
      </span>
      <h1 className="kw-display mt-4 text-ink">Connect the Chrome extension?</h1>
      <p className="mt-2 text-body text-ink-muted">The extension will use your account in this browser, so you can do daily tasks without opening the portal.</p>

      <div className="mt-5 rounded-[12px] border border-line bg-slab-2 px-4 py-3">
        <div className="flex items-center gap-3">
          <UserAvatar name={props.person.name} src={props.person.image} size="md" />
          <div className="min-w-0">
            <p className="truncate text-ui font-semibold text-ink">{props.person.name}</p>
            <p className="truncate text-cell text-ink-muted">{props.person.email}</p>
          </div>
        </div>
        <p className="mt-3 flex items-center gap-2 border-t border-line pt-3 text-cell text-ink">
          <Laptop className="size-4 shrink-0 text-ink-muted" aria-hidden />
          <span>
            {props.deviceLabel} <span className="text-ink-muted">· this browser</span>
          </span>
        </p>
      </div>

      <h2 className="mt-5 text-2xs font-semibold text-ink">It will be able to</h2>
      <ul className="mt-2 space-y-1.5">
        {props.scopeLines.map((line) => (
          <li key={line} className="flex items-start gap-2.5 text-cell text-ink">
            <Check className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
            <span>{line}</span>
          </li>
        ))}
      </ul>
      <h2 className="mt-4 text-2xs font-semibold text-ink">It will never see</h2>
      <p className="mt-2 flex items-start gap-2.5 text-cell text-ink">
        <Ban className="mt-0.5 size-4 shrink-0 text-ink-muted" aria-hidden />
        <span>Salaries, prices, or anyone’s legal name</span>
      </p>
      {props.developmentBuild && (
        <p className="mt-4 flex items-start gap-2.5 rounded-sm bg-warn-soft px-3 py-2.5 text-cell text-ink">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
          <span>This is a development build of the extension, not the one from the Chrome Web Store. Connect only if you loaded it yourself.</span>
        </p>
      )}

      <div className="mt-6 grid gap-2">
        <Button variant="node" size="lg" className="w-full" aria-disabled={working || undefined} onClick={() => !working && void connect()}>
          {working && <Spinner data-icon="inline-start" />}
          {working ? (phase.step === "approving" ? "Connecting…" : "Finishing in the extension…") : "Connect"}
        </Button>
        <Button variant="outline" size="lg" className="w-full" aria-disabled={working || undefined} onClick={() => !working && void cancel()}>
          Cancel
        </Button>
      </div>
      <p className="mt-4 text-2xs text-ink-muted" aria-live="polite">
        {working ? "Keep this tab open for a few seconds." : "You can disconnect it at any time in Connected devices."}
      </p>
    </div>
  );
}

const TONE = {
  ok: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
  neutral: "bg-slab-2 text-ink-muted",
} as const;

function Result({
  tone,
  icon: Icon,
  title,
  body,
  headingRef,
  children,
}: {
  tone: keyof typeof TONE;
  icon: typeof TriangleAlert;
  title: string;
  body: string;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  children?: React.ReactNode;
}) {
  return (
    <div className="kw-settle slab p-6 md:p-8" style={{ "--i": 0 } as React.CSSProperties} role="status">
      <span className={cn("grid size-12 place-items-center rounded-full", TONE[tone])}>
        <Icon className="size-6" aria-hidden />
      </span>
      <h1 ref={headingRef} tabIndex={-1} className="kw-display mt-4 text-ink outline-none">
        {title}
      </h1>
      <p className="mt-2 text-body text-ink-muted">{body}</p>
      {children && <div className="mt-6 flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}
