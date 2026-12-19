"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { CircleAlert, CircleCheck } from "lucide-react";
import { acknowledgeShareAction, requestShareCodeAction } from "../actions";

/**
 * Client acknowledgement (DOC-05): name, title, email, explicit confirmation of the exact
 * version and content hash, optionally verified by a one-time email code. Plain wording:
 * this records an acknowledgement, it is not a contract signature. "Record acknowledgement"
 * is the share page's one node (DIRECTION.md §11.12).
 */
export function AckForm({
  token,
  statement,
  versionLabel,
  hashShort,
  requireEmailCode,
  presetName,
  presetEmail,
}: {
  token: string;
  statement: string;
  versionLabel: string;
  hashShort: string;
  requireEmailCode: boolean;
  presetName: string;
  presetEmail: string;
}) {
  const router = useRouter();
  const [name, setName] = useState(presetName);
  const [title, setTitle] = useState("");
  const [email, setEmail] = useState(presetEmail);
  const [code, setCode] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);

  const sendCode = async () => {
    setBusy(true);
    setErrors({});
    const r = await requestShareCodeAction({ token, name, email });
    setBusy(false);
    setMessage({ ok: r.ok, text: r.ok ? (r.message ?? "Code sent.") : r.message });
    if (!r.ok) setErrors(r.fieldErrors ?? {});
    else setCodeSent(true);
  };

  const submit = async () => {
    setBusy(true);
    setErrors({});
    const r = await acknowledgeShareAction({ token, name, title, email, code: requireEmailCode ? code : undefined, confirm });
    setBusy(false);
    if (r.ok) {
      setDone(true);
      router.refresh();
      return;
    }
    setMessage({ ok: false, text: r.message });
    setErrors(r.fieldErrors ?? {});
  };

  if (done) {
    return (
      <p role="status" className="flex items-start gap-3 rounded-[var(--r-tile)] bg-ok-bg px-4 py-3 text-body text-ink">
        <CircleCheck className="mt-0.5 size-5 shrink-0 text-ok-ink" aria-hidden />
        <span>
          <span className="font-semibold">Thank you, {name}.</span> We recorded that you read {versionLabel} today, and let the portal know.
        </span>
      </p>
    );
  }

  /** Form error (§8): Bad text with a slash glyph under the field, `role="alert"`, the input kept. */
  const err = (k: string) =>
    errors[k] ? (
      <p id={`ack-${k}-error`} role="alert" className="flex items-center gap-1.5 text-meta text-bad-ink">
        <CircleAlert className="size-4 shrink-0" aria-hidden /> {errors[k]}
      </p>
    ) : null;

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="ack-name">Full name</Label>
          <Input id="ack-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? "ack-name-error" : undefined} />
          {err("name")}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ack-title">
            Job title <span className="font-normal text-ink-2">(optional)</span>
          </Label>
          <Input id="ack-title" autoComplete="organization-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Owner" />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="ack-email">Work email</Label>
          <Input
            id="ack-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? "ack-email-error" : undefined}
          />
          {err("email")}
        </div>
      </div>

      {requireEmailCode && (
        <div className="space-y-3 border-t border-line pt-4">
          <p className="text-body text-ink">We email you a 6-digit code. It shows the confirmation really comes from you.</p>
          <div className="flex flex-wrap items-end gap-3">
            <Button type="button" variant="outline" onClick={sendCode} disabled={busy || !email || !name}>
              {busy && !codeSent && <Spinner data-icon="inline-start" />} {codeSent ? "Send a new code" : "Email me a code"}
            </Button>
            {codeSent && (
              <div className="space-y-1.5">
                <Label htmlFor="ack-code">6-digit code</Label>
                <Input
                  id="ack-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  className="tabular w-40 text-[1.125rem] tracking-[0.3em]"
                  aria-invalid={Boolean(errors.code)}
                  aria-describedby={errors.code ? "ack-code-error" : undefined}
                />
              </div>
            )}
          </div>
          {err("code")}
        </div>
      )}

      <div className="space-y-2 border-t border-line pt-4">
        <div className="flex items-start gap-3 text-body text-ink">
          <Checkbox id="ack-confirm" checked={confirm} onCheckedChange={(v) => setConfirm(v === true)} aria-describedby="ack-statement" className="mt-1" />
          {/* min-w-0 + overflow-wrap: the statement carries the full content hash as one token, which
              must wrap inside a 390px phone instead of pushing the page sideways. */}
          <Label htmlFor="ack-confirm" id="ack-statement" className="block min-w-0 cursor-pointer text-body leading-[1.5] font-normal [overflow-wrap:anywhere]">
            <span>
              I have read version {versionLabel} (fingerprint <span className="tabular">{hashShort}</span>). <span className="text-ink-2">{statement}</span>
            </span>
          </Label>
        </div>
        {err("confirm")}
      </div>

      {message && (
        <p role={message.ok ? "status" : "alert"} className={message.ok ? "flex items-center gap-1.5 text-meta text-ink-2" : "flex items-center gap-1.5 text-meta text-bad-ink"}>
          {message.ok ? <CircleCheck className="size-4 shrink-0 text-ok-ink" aria-hidden /> : <CircleAlert className="size-4 shrink-0" aria-hidden />}
          {message.text}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <span className="text-meta text-ink-2" aria-live="polite">
          {busy
            ? "Recording…"
            : !name || !email
              ? "Add your name and email first."
              : requireEmailCode && code.length !== 6
                ? "Enter the 6-digit code from your email."
                : !confirm
                  ? "Tick the box above to confirm."
                  : `Records ${versionLabel} as read by ${name}.`}
        </span>
        <Button type="submit" variant="primary" size="lg" className="max-sm:w-full" disabled={busy || !confirm || !name || !email || (requireEmailCode && code.length !== 6)}>
          {busy && <Spinner data-icon="inline-start" />} {busy ? "Recording…" : "Confirm I read it"}
        </Button>
      </div>
    </form>
  );
}
