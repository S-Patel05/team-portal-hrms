import { useEffect, useState, type ReactNode } from "react";
import { browser } from "wxt/browser";
import { ArrowUpRight, Check, Settings, Unplug } from "lucide-react";
import { cancelConnect, CONNECT_TTL_MS, expireStaleConnect, startConnect } from "@/lib/auth";
import { targetPortalOrigin } from "@/lib/environment";
import { messageOf } from "@/lib/errors";
import { portalHost } from "@/lib/portal";
import { connectNoticeItem, settingsItem, type AuthProblem } from "@/lib/storage";
import { AppMark } from "../brand";
import { APP_NAME } from "@/lib/env";
import { useStorageItem, type ConnectionState } from "../hooks";
import { Button } from "../ui/button";
import { ErrorLine } from "../ui/display";
import { Spinner } from "../ui/spinner";

const PROBLEM_TEXT: Record<AuthProblem["code"], { title: string; body: string }> = {
  grant_revoked: {
    title: "This browser was disconnected",
    body: "Someone disconnected it in the portal (you or an admin), or it signed in twice with an old key. Connect again to keep using the portal here.",
  },
  account_inactive: {
    title: "Your portal account is not active",
    body: "Ask your admin to turn it back on. Then connect this browser again.",
  },
  invalid_grant: {
    title: "Your connection has ended",
    body: "Connections end after 30 days without use, and after 90 days in any case. Connect again to keep using the portal here.",
  },
};

const ABILITIES = ["Clock in and out, and set your status", "See and finish today’s tasks", "Request leave and answer approvals", "Get your notifications on this computer"];

type Waiting = Extract<ConnectionState, { status: "pending" | "disconnected" }>;

/** Not connected: one screen, one button (NOTES §9). Revoked and "finish in the new tab" are states of it. */
export function ConnectScreen({ state }: { state: Waiting }) {
  const [target, setTarget] = useState<{ origin: string; pinned: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settings = useStorageItem(settingsItem);
  const notice = useStorageItem(connectNoticeItem);
  const { portal, localPort } = settings.value;

  // Follow Options: the portal (or its local port) can change while this screen stays mounted.
  useEffect(() => {
    let alive = true;
    void targetPortalOrigin().then((t) => alive && setTarget(t));
    return () => {
      alive = false;
    };
  }, [portal, localPort]);

  // A Connect that can no longer finish (the server refuses codes this old): stop waiting.
  const startedAt = state.status === "pending" ? state.pending.startedAt : null;
  useEffect(() => {
    if (startedAt === null) return;
    const t = setTimeout(() => void expireStaleConnect(), Math.max(0, startedAt + CONNECT_TTL_MS - Date.now()) + 1000);
    return () => clearTimeout(t);
  }, [startedAt]);

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      // Resolve again at click time, so Connect always opens the portal Options shows now.
      const now = await targetPortalOrigin();
      setTarget(now);
      await startConnect(now.origin);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  if (state.status === "pending") {
    const tabId = state.pending.tabId;
    return (
      <Centered>
        <span className="grid size-12 place-items-center rounded-full bg-signal-soft text-signal-text">
          <Spinner className="size-5" />
        </span>
        <h1 className="mt-4 text-head text-foreground">Finish in the new tab</h1>
        <p className="mt-2 text-body text-muted-foreground">Press Connect on the portal page. This updates by itself when you are done.</p>
        <div className="mt-6 grid w-full gap-2">
          {tabId !== null && (
            <Button variant="primary" size="lg" className="w-full" onClick={() => void browser.tabs.update(tabId, { active: true }).catch(() => connect())}>
              Show the portal tab
            </Button>
          )}
          <Button variant="outline" size="lg" className="w-full" onClick={() => void cancelConnect()}>
            Cancel
          </Button>
        </div>
      </Centered>
    );
  }

  const problem = state.problem ? PROBLEM_TEXT[state.problem.code] : null;
  return (
    <Centered>
      {problem ? (
        <span className="grid size-12 place-items-center rounded-full bg-warning-soft text-warning">
          <Unplug aria-hidden className="size-6" />
        </span>
      ) : (
        <AppMark className="size-12" />
      )}
      <h1 className="mt-4 text-head text-foreground">{problem ? problem.title : `Connect ${APP_NAME} to your account`}</h1>
      <p className="mt-2 text-body text-muted-foreground">
        {problem ? problem.body : "You’ll confirm in a new tab with your portal sign-in. No password is needed."}
      </p>
      {!problem && (
        <ul className="mt-5 grid w-full gap-2 text-left">
          {ABILITIES.map((a) => (
            <li key={a} className="flex items-start gap-2.5 text-cell text-foreground">
              <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
              {a}
            </li>
          ))}
        </ul>
      )}
      {error ? (
        <ErrorLine className="mt-5 w-full text-left" message={error} />
      ) : (
        notice.value && <ErrorLine className="mt-5 w-full text-left" message={notice.value.message} />
      )}
      <Button variant="primary" size="lg" className="mt-6 w-full" busy={busy} disabled={!target} onClick={() => void connect()}>
        {problem ? "Connect again" : "Connect to the portal"}
      </Button>
      {target && (
        <p className="mt-4 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
          <span>
            Portal: <span className="font-medium text-foreground">{portalHost(target.origin)}</span>
            {target.pinned && " (set by your admin)"}
          </span>
          <button type="button" onClick={() => void browser.runtime.openOptionsPage()} className="inline-flex items-center gap-1 rounded-xs font-medium text-signal-text hover:underline">
            <Settings aria-hidden className="size-3.5" />
            Settings
          </button>
        </p>
      )}
      <a
        href={target ? `${target.origin}/settings/devices` : undefined}
        target="_blank"
        rel="noreferrer"
        className="mt-2 inline-flex items-center gap-1 text-2xs text-muted-foreground hover:text-foreground hover:underline"
      >
        Connected devices in the portal
        <ArrowUpRight aria-hidden className="size-3.5" />
      </a>
    </Centered>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <main className="kw-enter mx-auto flex w-full max-w-[22rem] flex-1 flex-col items-center justify-center px-6 py-10 text-center">{children}</main>
  );
}
