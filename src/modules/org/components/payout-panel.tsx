"use client";

import { useEffect, useRef, useState } from "react";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { KeyValueGrid } from "@/components/shell/key-value-grid";
import { collectPayoutRevealAction, requestPayoutRevealAction, updatePayoutAction } from "../actions";
import { PAYMENT_MODES, PAYMENT_MODE_LABELS, maskedAccount, type PaymentMode } from "../fields";
import { createRevealKeyPair, groupAccountNumber, openSealed, type SealedValue } from "../reveal-crypto";
import { FormError, FormField, NativeSelect, useAction } from "./form-bits";

export interface PayoutSummaryProps {
  paymentMode: PaymentMode;
  payCurrency: string;
  bankName: string | null;
  bankAccountTitle: string | null;
  last4: string | null;
  hasAccountNumber: boolean;
  canEdit: boolean;
  canReveal: boolean;
  revealNeedsReason: boolean;
}

const VISIBLE_SECONDS = 30;

/**
 * Reveal (ORG-09): this browser makes a one-time key pair, the worker seals the number to
 * it, and only this tab can open it. Shown for 30 seconds, then hidden again.
 */
function RevealControl({ employeeId, needsReason }: { employeeId: string; needsReason: boolean }) {
  const [stage, setStage] = useState<"idle" | "reason" | "working" | "shown">("idle");
  const [reason, setReason] = useState("");
  const [value, setValue] = useState<string | null>(null);
  const [left, setLeft] = useState(VISIBLE_SECONDS);
  const [error, setError] = useState<string | null>(null);
  const cancelled = useRef(false);

  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
    };
  }, []);

  useEffect(() => {
    if (stage !== "shown") return;
    const t = setInterval(() => {
      setLeft((s) => {
        if (s <= 1) {
          setValue(null);
          setStage("idle");
          return VISIBLE_SECONDS;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [stage]);

  const reveal = async () => {
    setError(null);
    setStage("working");
    try {
      const keys = await createRevealKeyPair();
      const res = await requestPayoutRevealAction({ employeeId, reason, publicKey: keys.publicKey });
      if (!res.ok) {
        setError(res.error.message);
        setStage(needsReason ? "reason" : "idle");
        return;
      }
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline && !cancelled.current) {
        await new Promise((r) => setTimeout(r, 700));
        const poll = await collectPayoutRevealAction({ requestId: res.data.requestId });
        if (!poll.ok) {
          setError(poll.error.message);
          break;
        }
        if (poll.data.status === "pending") continue;
        if (poll.data.status === "ready" && "sealed" in poll.data && poll.data.sealed) {
          const plain = await openSealed(poll.data.sealed as SealedValue, keys.privateKey, res.data.requestId);
          setValue(plain);
          setLeft(VISIBLE_SECONDS);
          setStage("shown");
          setReason("");
          return;
        }
        setError("error" in poll.data && poll.data.error ? String(poll.data.error) : "The reveal expired. Try again.");
        break;
      }
      if (!cancelled.current && Date.now() >= deadline) setError("The background worker didn’t answer in time. It may be offline; try again in a minute.");
    } catch {
      setError("This browser couldn’t open the sealed value. Try again, or use a current version of Chrome, Edge, Safari or Firefox.");
    }
    setStage("idle");
  };

  if (stage === "shown" && value) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="tabular rounded-xs border border-line-strong bg-slab-2 px-2 py-1 text-body tracking-wide text-ink">{groupAccountNumber(value)}</span>
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(value);
            toast.success("Copied. Clear your clipboard when you’re done.");
          }}
        >
          Copy
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setValue(null);
            setStage("idle");
          }}
        >
          Hide
        </Button>
        <span className="tabular text-cell text-ink-muted" aria-live="polite">
          Hides in {left} s
        </span>
      </div>
    );
  }

  if (stage === "reason") {
    return (
      <form
        className="flex w-full flex-col gap-2 sm:flex-row sm:items-start"
        onSubmit={(e) => {
          e.preventDefault();
          void reveal();
        }}
      >
        <div className="flex-1">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why do you need the full number? (recorded in the audit log)" aria-label="Reason for revealing the account number" autoFocus />
          {error && (
            <p role="alert" className="mt-1.5 flex items-center gap-1.5 text-cell text-bad">
              <span className="glyph" data-shape="slash" aria-hidden />
              {error}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setStage("idle")}>
            Cancel
          </Button>
          <Button type="submit" size="sm" variant="outline" disabled={reason.trim().length < 5}>
            Reveal
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <Button size="sm" variant="outline" className="w-fit" disabled={stage === "working"} onClick={() => (needsReason ? setStage("reason") : void reveal())}>
        {stage === "working" ? <Spinner data-icon="inline-start" /> : null}
        {stage === "working" ? "Decrypting for this browser…" : "Reveal full number"}
      </Button>
      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-cell text-bad">
          <span className="glyph" data-shape="slash" aria-hidden />
          {error}
        </p>
      )}
    </div>
  );
}

export function PayoutPanel({ employeeId, summary, isSelf }: { employeeId: string; summary: PayoutSummaryProps; isSelf: boolean }) {
  const [editing, setEditing] = useState(false);
  const { run, pending, errorFor, formError, fieldErrors } = useAction();
  const [mode, setMode] = useState<PaymentMode>(summary.paymentMode);
  const [bankName, setBankName] = useState(summary.bankName ?? "");
  const [title, setTitle] = useState(summary.bankAccountTitle ?? "");
  const [account, setAccount] = useState("");

  if (!editing) {
    return (
      <div className="space-y-5">
        <KeyValueGrid
          items={[
            { label: "Payment method", value: PAYMENT_MODE_LABELS[summary.paymentMode] },
            { label: "Contract currency", value: summary.payCurrency },
            { label: "Bank", value: summary.bankName },
            { label: "Account title", value: summary.bankAccountTitle },
            {
              label: "Account number",
              wide: true,
              value: (
                <div className="space-y-2">
                  <span className="tabular inline-flex items-center gap-1.5">
                    <Lock className="size-3.5 text-ink-muted" aria-label="Encrypted" />
                    {maskedAccount(summary.last4)}
                  </span>
                  {summary.canReveal && summary.hasAccountNumber && <RevealControl employeeId={employeeId} needsReason={summary.revealNeedsReason} />}
                </div>
              ),
            },
          ]}
        />
        <p className="max-w-[60ch] text-cell text-ink-muted">
          Stored encrypted. Only the last four digits are shown; revealing the full number is decrypted by the background worker for this browser only and recorded in the audit log.
          {isSelf ? " The People team is told whenever you change these details." : " The employee is told whenever someone else changes them."}
        </p>
        {summary.canEdit && (
          <Button variant="outline" onClick={() => setEditing(true)}>
            Change payout details
          </Button>
        )}
      </div>
    );
  }

  return (
    <form
      className="grid max-w-[35rem] grid-cols-1 gap-4 sm:grid-cols-2"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(() => updatePayoutAction({ employeeId, data: { paymentMode: mode, bankName, bankAccountTitle: title, accountNumber: account || undefined } }), {
          success: (r) => (r.changed.length ? "Payout details saved" : "Nothing changed"),
        });
        if (ok) {
          setAccount("");
          setEditing(false);
        }
      }}
    >
      <FormField label="Payment method" htmlFor="pay-mode" error={errorFor("data.paymentMode")}>
        <NativeSelect id="pay-mode" value={mode} onChange={(e) => setMode(e.target.value as PaymentMode)}>
          {PAYMENT_MODES.map((m) => (
            <option key={m} value={m}>
              {PAYMENT_MODE_LABELS[m]}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <FormField label="Bank" htmlFor="pay-bank" error={errorFor("data.bankName")} required={mode === "bank_transfer"}>
        <Input id="pay-bank" value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="e.g. Riverstone Bank" autoComplete="off" />
      </FormField>
      <FormField label="Account title" htmlFor="pay-title" error={errorFor("data.bankAccountTitle")} description="Exactly as the bank has it.">
        <Input id="pay-title" value={title} onChange={(e) => setTitle(e.target.value)} autoComplete="off" />
      </FormField>
      <FormField
        label={summary.hasAccountNumber ? "New IBAN or account number" : "IBAN or account number"}
        htmlFor="pay-account"
        error={errorFor("data.accountNumber")}
        description={summary.hasAccountNumber ? `Leave blank to keep ${maskedAccount(summary.last4)}.` : "PK IBANs are checked for typos."}
      >
        <Input id="pay-account" value={account} onChange={(e) => setAccount(e.target.value)} placeholder="PK36 MEZN 0001 0101 0456 7890" autoComplete="off" spellCheck={false} className="tabular" />
      </FormField>
      <div className="sm:col-span-2">
        <FormError message={Object.keys(fieldErrors).length ? null : formError} />
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-line pt-4 sm:col-span-2">
        <span className="text-cell text-ink-muted">{isSelf ? "The People team is told when you save" : "The employee is told when you save"}</span>
        <span className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" variant="node" disabled={pending}>
            {pending && <Spinner data-icon="inline-start" />}
            Save payout details
          </Button>
        </span>
      </div>
    </form>
  );
}
