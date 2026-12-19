"use client";

import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { useAction } from "@/modules/org/components/form-bits";
import { requeueFailedEmailsAction, sendTestEmailAction, verifyEmailConnectionAction } from "../actions";
import type { EmailStatus } from "../email";

const DRIVER_LABEL: Record<EmailStatus["driver"], string> = {
  smtp: "SMTP",
  resend: "Resend",
  log: "Log only",
};

function overall(s: EmailStatus): { tone: StatusTone; label: string } {
  if (s.devMode && (s.driver === "log" || s.devMode.allowlistSize === 0)) return { tone: "warning", label: "Dev mode: logging only" };
  if (s.driver === "log") return { tone: "warning", label: "Not sending" };
  if (!s.configured) return { tone: "danger", label: "Missing credentials" };
  if (s.paused) return { tone: "danger", label: "Delivery paused" };
  if (s.lastVerify && !s.lastVerify.ok) return { tone: "danger", label: "Check failed" };
  if (s.lastVerify?.ok) return { tone: "success", label: "Connected" };
  return { tone: "neutral", label: "Not checked yet" };
}

const Code = ({ children }: { children: React.ReactNode }) => <code className="rounded-xs bg-slab-2 px-1 text-cell text-ink">{children}</code>;

/** What the non-production guard does with the current settings, in one sentence. */
function devModeDetail(s: EmailStatus): React.ReactNode {
  const dev = s.devMode!;
  if (dev.autoSuppressed) {
    return (
      <>
        {dev.autoSuppressed === "smtp" ? "SMTP" : "Resend"} credentials are set, but <Code>EMAIL_DRIVER=auto</Code> never sends outside production, so every
        email is written to the server log.
      </>
    );
  }
  if (s.driver === "log") return <>Every email is written to the server log.</>;
  if (dev.allowlistSize === 0) {
    return (
      <>
        <Code>EMAIL_DRIVER={s.driver}</Code> is set, but <Code>EMAIL_DEV_ALLOWLIST</Code> is empty, so every email is written to the server log.
      </>
    );
  }
  return (
    <>
      <Code>EMAIL_DRIVER={s.driver}</Code> is set: only the {dev.allowlistSize} allowlisted {dev.allowlistSize === 1 ? "entry receives" : "entries receive"} real
      email. Your address is {dev.youAllowlisted ? "on" : "not on"} the list.
      {dev.allowedDomains.length > 0 && (
        <>
          {" "}
          Everyone at {dev.allowedDomains.join(", ")} receives real email, including the reminders the worker sends on its own schedule.
        </>
      )}
    </>
  );
}

/** Extra guard facts: why a production build is guarded, and which allowlist entries were dropped. */
function devModeNotes(s: EmailStatus): React.ReactNode {
  const dev = s.devMode!;
  return (
    <>
      {dev.reason === "local_app_url" && (
        <p className="mt-1">
          This is a production build, but <Code>APP_URL</Code> points at this computer, so the development guard applies.
        </p>
      )}
      {dev.ignoredDomains.length > 0 && (
        <p className="mt-1">
          Ignored in <Code>EMAIL_DEV_ALLOWLIST</Code>: {dev.ignoredDomains.map((d, i) => (
            <span key={d}>
              {i > 0 ? ", " : ""}
              <Code>{d}</Code>
            </span>
          ))}
          . Every seeded person is on that domain, so EOD, leave and checklist reminders would mail all of them. List exact addresses instead.
        </p>
      )}
    </>
  );
}

/** A fact as a ledger row: key column in Muted, value in Ink. */
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid min-h-9 grid-cols-[8rem_minmax(0,1fr)] items-baseline gap-x-4 border-b border-line py-1.5 text-body last:border-0">
      <dt className="text-cell text-ink-muted">{label}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  );
}

/** Email card in Company settings: driver, sender, last check, and the two admin checks. */
export function EmailCard({ status, timeZone, myEmail }: { status: EmailStatus; timeZone: string; myEmail: string }) {
  const verify = useAction();
  const test = useAction();
  const requeue = useAction();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const state = overall(status);
  const busy = verify.pending || test.pending || requeue.pending;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge tone={state.tone} className="text-body">
          {state.label}
        </StatusBadge>
        <span className="text-cell text-ink-muted">· {DRIVER_LABEL[status.driver]}</span>
      </div>

      {status.devMode && (
        <Alert role="note">
          <TriangleAlert aria-hidden className="size-4 shrink-0" />
          <AlertTitle>
            Dev mode: emails are logged unless the recipient is on <Code>EMAIL_DEV_ALLOWLIST</Code> and <Code>EMAIL_DRIVER=smtp</Code>
          </AlertTitle>
          <AlertDescription className="text-cell">
            <p>{devModeDetail(status)}</p>
            {devModeNotes(status)}
          </AlertDescription>
        </Alert>
      )}

      <dl>
        <Row label="Sending as">
          {status.driver === "log" ? <span className="text-ink-muted">Nothing is sent</span> : status.from}
          {status.senderDiffers && (
            <p className="mt-1 text-cell text-ink-muted">
              This is not the SMTP mailbox, so Gmail replaces it with the mailbox address unless it is a verified &ldquo;Send mail as&rdquo; alias. Remove <Code>EMAIL_FROM</Code> to send
              as the mailbox.
            </p>
          )}
        </Row>
        {status.smtp && (
          <Row label="Server">
            <span className="tabular">
              {status.smtp.host}:{status.smtp.port}
            </span>{" "}
            <span className="text-ink-muted">· {status.smtp.secure ? "TLS" : "STARTTLS"}</span>
          </Row>
        )}
        <Row label="Last connection check">
          {status.lastVerify ? (
            <>
              <StatusBadge tone={status.lastVerify.ok ? "success" : "danger"} className="text-body">
                {status.lastVerify.ok ? "Passed" : "Failed"}
              </StatusBadge>{" "}
              <span className="text-ink-muted">
                · <DateTimeText value={status.lastVerify.at} timeZone={timeZone} format="relative" />
                {status.lastVerify.by ? ` by ${status.lastVerify.by}` : ""}
              </span>
              {status.lastVerify.reason && <p className="mt-1 text-cell text-ink-muted">{status.lastVerify.reason}</p>}
            </>
          ) : (
            <span className="text-ink-muted">Never</span>
          )}
        </Row>
        {status.paused && (
          <Row label="Delivery paused">
            <span className="text-bad">
              Since <DateTimeText value={status.paused.at} timeZone={timeZone} format="relative" />
            </span>
            <p className="mt-1 text-cell text-ink-muted">
              {status.paused.reason ? `${status.paused.reason} ` : ""}
              Notification emails stay queued and are retried automatically. After fixing the credentials, verify the connection to resume right away.
            </p>
          </Row>
        )}
        <Row label="Last 7 days">
          <span className="tabular">
            {status.sent7d} sent · {status.failed7d} failed{status.queued > 0 ? ` · ${status.queued} queued` : ""}
          </span>
          {status.lastFailure && status.failed7d > 0 && (
            <p className="mt-1 text-cell text-ink-muted">
              Latest failure <DateTimeText value={status.lastFailure.at} timeZone={timeZone} format="relative" />
              {status.lastFailure.reason ? `: ${status.lastFailure.reason}` : ""}
            </p>
          )}
        </Row>
      </dl>

      {status.driver === "log" && !status.devMode && (
        <p className="text-cell text-ink-muted">
          To send through Gmail, set <Code>SMTP_USER</Code> and <Code>GOOGLE_APP_PASS</Code> in the server environment and restart the web and worker processes.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={async () => {
            setResult(null);
            const r = await verify.run(() => verifyEmailConnectionAction({}), { success: (d) => (d.ok ? "Connection verified" : null) });
            if (r) setResult({ ok: r.ok, text: r.reason });
          }}
        >
          {verify.pending ? <Spinner data-icon="inline-start" /> : null}
          Verify connection
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={busy || status.driver === "log"}
          title={
            status.driver === "log"
              ? "Configure a driver first"
              : status.devMode && !status.devMode.youAllowlisted
                ? `${myEmail} is not on EMAIL_DEV_ALLOWLIST, so the test is only logged`
                : `Sends one email to ${myEmail}`
          }
          onClick={async () => {
            setResult(null);
            const r = await test.run(() => sendTestEmailAction({}), { success: (d) => (d.ok ? `Test email sent to ${d.to}` : null) });
            if (r) setResult({ ok: r.ok, text: r.reason });
          }}
        >
          {test.pending ? <Spinner data-icon="inline-start" /> : null}
          Send a test email to me
        </Button>
        {status.retryable > 0 && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy || status.driver === "log"}
            title="Queues failed emails from the last 7 days again"
            onClick={async () => {
              setResult(null);
              const r = await requeue.run(() => requeueFailedEmailsAction({}), {
                success: (d) => (d.requeued > 0 ? `${d.requeued} ${d.requeued === 1 ? "email" : "emails"} queued again` : "Nothing to retry"),
              });
              if (r) setResult({ ok: true, text: r.requeued > 0 ? `${r.requeued} queued for delivery.` : "Nothing to retry." });
            }}
          >
            {requeue.pending ? <Spinner data-icon="inline-start" /> : null}
            Retry {status.retryable} failed
          </Button>
        )}
      </div>
      <p aria-live="polite" className={result ? "flex items-center gap-1.5 text-cell text-ink" : "sr-only"}>
        {result && (result.ok ? <CircleCheck aria-hidden className="size-4 shrink-0 text-ok" /> : <CircleAlert aria-hidden className="size-4 shrink-0 text-bad" />)}
        {result?.text ?? ""}
      </p>
      <p className="text-cell text-ink-muted">Verify signs in to the mail server without sending anything. Both checks are audited.</p>
    </div>
  );
}
