"use client";

import { useRef, useState, type ReactNode } from "react";
import { Camera } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { UserAvatar } from "@/components/shell/user-avatar";
import { DateTimeText } from "@/components/shell/date-time-text";
import { useRouter } from "next/navigation";
import {
  addAllowedEmailAction,
  archiveEmployeeAction,
  deactivateEmployeeAction,
  reactivateEmployeeAction,
  removePhotoAction,
  restoreEmployeeAction,
  revokeAllowedEmailAction,
  uploadPhotoAction,
} from "../actions";
import { FormField, syncTabParam, useAction } from "./form-bits";

/** URL-synced tabs for record pages; panels are rendered on the server and passed in. */
export function RecordTabs({ tabs, defaultTab }: { tabs: { id: string; label: string; count?: number; content: ReactNode }[]; defaultTab: string }) {
  const initial = tabs.some((t) => t.id === defaultTab) ? defaultTab : tabs[0]?.id;
  return (
    <Tabs defaultValue={initial} onValueChange={syncTabParam} className="kw-settle gap-5" style={{ "--i": 1 } as React.CSSProperties}>
      <div className="-mx-1 overflow-x-auto px-1">
        <TabsList variant="line" className="h-auto w-max p-0">
          {tabs.map((t) => (
            <TabsTrigger key={t.id} value={t.id}>
              {t.label}
              {t.count !== undefined && <span className="tabular text-cell text-ink-muted">{t.count}</span>}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {tabs.map((t) => (
        <TabsContent key={t.id} value={t.id} className="outline-none">
          {t.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}

/** Photo picker on the avatar (ORG-06). Images only; re-validated server side. */
export function PhotoUploader({ employeeId, name, src, size = "xl" }: { employeeId: string; name: string; src: string | null; size?: "lg" | "xl" }) {
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const upload = async (file: File) => {
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Pick an image under 5 MB.");
      return;
    }
    setBusy(true);
    const fd = new FormData();
    fd.set("file", file);
    fd.set("employeeId", employeeId);
    const res = await uploadPhotoAction(fd);
    setBusy(false);
    if (!res.ok) toast.error(res.error.message);
    else {
      toast.success("Photo updated");
      router.refresh();
    }
  };
  return (
    <div className="flex items-center gap-4">
      <span className="relative">
        <UserAvatar name={name} src={src} size={size} />
        {busy && (
          <span className="absolute inset-0 grid place-items-center rounded-full bg-ground/60">
            <Spinner />
          </span>
        )}
      </span>
      <div className="flex flex-col items-start gap-1">
        <Button size="sm" variant="outline" onClick={() => input.current?.click()} disabled={busy}>
          <Camera data-icon="inline-start" />
          {src ? "Change photo" : "Upload photo"}
        </Button>
        <p className="text-cell text-ink-muted">PNG, JPG or WebP · up to 5 MB</p>
        {src && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={async () => {
              const r = await removePhotoAction({ employeeId });
              if (r.ok) router.refresh();
              else toast.error(r.error.message);
            }}
          >
            Remove
          </Button>
        )}
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          aria-label="Choose a profile photo"
          tabIndex={-1}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}

/**
 * Deactivate / reactivate / archive / restore (ORG-01, AUTH-05). `blocked` carries the
 * server's Owner-rule refusal (BUILD-CONTRACT §10: nobody but the Owner deactivates or
 * reactivates the Owner or a Super Admin), so the control explains instead of failing.
 */
export function LifecycleActions({
  employeeId,
  name,
  status,
  isSelf,
  blocked,
}: {
  employeeId: string;
  name: string;
  status: "active" | "inactive" | "archived";
  isSelf: boolean;
  blocked?: { deactivate?: string | null; reactivate?: string | null };
}) {
  const { run } = useAction();
  const [reason, setReason] = useState("");
  if (isSelf) return null;
  const refusal = status === "active" ? blocked?.deactivate : status === "inactive" ? blocked?.reactivate : null;
  if (refusal)
    return (
      <span className="inline-flex flex-col items-end gap-1">
        <Button variant="outline" aria-disabled="true" aria-describedby="lifecycle-blocked" onClick={() => toast.info(refusal)}>
          {status === "active" ? "Deactivate access" : "Reactivate"}
        </Button>
        <span id="lifecycle-blocked" className="max-w-64 text-right text-cell text-ink-muted">
          {refusal}
        </span>
      </span>
    );
  if (status === "active")
    return (
      <ConfirmDialog
        trigger={<Button variant="outline">Deactivate access</Button>}
        title={`Deactivate ${name}?`}
        description="They are signed out on every device within a minute and can’t sign in until reactivated. Their records stay. For a planned departure, start offboarding instead."
        confirmLabel="Deactivate"
        destructive
        onConfirm={async () => {
          if (reason.trim().length < 3) {
            toast.error("Say why access is being removed.");
            return false;
          }
          return Boolean(await run(() => deactivateEmployeeAction({ employeeId, reason }), { success: (r) => `${name} deactivated · ${r.sessionsRevoked} session(s) ended` }));
        }}
      >
        <FormField label="Reason (kept in the audit log)" htmlFor="deact-reason">
          <Textarea id="deact-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="e.g. Contract ended on 31 December" />
        </FormField>
      </ConfirmDialog>
    );
  if (status === "inactive")
    return (
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => run(() => reactivateEmployeeAction({ employeeId }), { success: `${name} can sign in again` })}>
          Reactivate
        </Button>
        <ConfirmDialog
          trigger={<Button className="text-bad fine:hover:bg-bad-soft" variant="outline">Archive record</Button>}
          title={`Archive ${name}’s record?`}
          description="It leaves the people list and their team memberships end. Documents, payroll history and the audit trail are kept, and you can restore it."
          confirmLabel="Archive"
          onConfirm={async () => Boolean(await run(() => archiveEmployeeAction({ employeeId, reason: "" }), { success: `${name} archived` }))}
        />
      </div>
    );
  return (
    <Button variant="outline" onClick={() => run(() => restoreEmployeeAction({ employeeId }), { success: `${name} restored (still deactivated)` })}>
      Restore record
    </Button>
  );
}

export interface AlternateEmailRow {
  id: string;
  email: string;
  note: string | null;
  googleSub: string | null;
  boundAt: Date | string | null;
  createdAt: Date | string;
  revokedAt: Date | string | null;
}

/** Alternate Google sign-ins for one employee (AUTH-03). */
export function AlternateEmails({
  employeeId,
  rows,
  timeZone,
  canManage,
  canAdd = canManage,
}: {
  employeeId: string;
  rows: AlternateEmailRow[];
  timeZone: string;
  /** Can revoke alternates (People team). */
  canManage: boolean;
  /** Can add one (Super Admins only: a personal Google account signs in as the person). */
  canAdd?: boolean;
}) {
  const { run, pending, errorFor } = useAction();
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  return (
    <div className="space-y-4">
      {rows.length === 0 ? (
        <p className="text-body text-ink-muted">Only their work Google account can sign in.</p>
      ) : (
        <ul className="ledger">
          {rows.map((r) => (
            <li key={r.id} className="ledger-row ledger-row--two">
              <div className="min-w-0">
                <p className={r.revokedAt ? "truncate text-body text-ink-muted line-through" : "truncate text-body text-ink"}>{r.email}</p>
                <p className="truncate text-cell text-ink-muted">
                  {r.revokedAt ? (
                    <>
                      Revoked <DateTimeText value={r.revokedAt} timeZone={timeZone} format="date" />
                    </>
                  ) : r.googleSub ? (
                    <>
                      Bound to a Google account <DateTimeText value={r.boundAt} timeZone={timeZone} format="date" />
                    </>
                  ) : (
                    "Not used yet; binds to the first Google account that signs in with it"
                  )}
                  {r.note ? ` · ${r.note}` : ""}
                </p>
              </div>
              {!r.revokedAt && canManage && (
                <ConfirmDialog
                  trigger={
                    <Button className="text-bad fine:hover:bg-bad-soft" size="sm" variant="outline" aria-label={`Revoke ${r.email}`}>
                      Revoke
                    </Button>
                  }
                  title={`Revoke ${r.email}?`}
                  description="That Google account can no longer sign in, and any session it holds ends."
                  confirmLabel="Revoke"
                  destructive
                  onConfirm={async () => Boolean(await run(() => revokeAllowedEmailAction({ allowedEmailId: r.id }), { success: "Alternate email revoked" }))}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage && !canAdd && <p className="text-cell text-ink-muted">Only a Super Admin can allow a personal Google account to sign in as someone.</p>}
      {canAdd && (
        <form
          className="grid grid-cols-1 gap-3 border-t border-line pt-4 sm:grid-cols-[1.4fr_1fr_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(() => addAllowedEmailAction({ employeeId, email, note: note || undefined }), { success: "Alternate email allowed" });
            if (ok) {
              setEmail("");
              setNote("");
            }
          }}
        >
          <FormField label="Personal Google account" htmlFor="alt-email" error={errorFor("email")} description="Must be a verified Google account.">
            <Input id="alt-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@gmail.com" />
          </FormField>
          <FormField label="Why" htmlFor="alt-note">
            <Input id="alt-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Travelling without the work laptop" />
          </FormField>
          <Button type="submit" variant="outline" disabled={pending || !email.includes("@")}>
            Allow this account
          </Button>
        </form>
      )}
    </div>
  );
}
