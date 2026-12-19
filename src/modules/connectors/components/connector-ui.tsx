"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { FormAlert, FormField, selectClass, useActionRunner } from "@/modules/clients/components/form-bits";
import { createConnectorAction, revokeConnectorCredentialAction, setConnectorCredentialAction, startProbeAction, updateConnectorAction } from "../actions";

type Auth = "none" | "bearer" | "header" | "query";
const AUTH_LABELS: Record<Auth, string> = {
  none: "No authentication (public API)",
  bearer: "Bearer token (Authorization header)",
  header: "API key in a header",
  query: "API key in a query parameter",
};

/** Register a connected client system (ENG-04). The credential field is write-only. */
export function NewConnectorDialog({ projectId, trigger }: { projectId: string; trigger: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const empty = { name: "", baseUrl: "", specPath: "", authType: "bearer" as Auth, authName: "", credential: "", allowedHosts: "", callBudget: "12" };
  const [v, setV] = useState(empty);
  const { run, pending, fieldErrors, formError } = useActionRunner();
  const set = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((p) => ({ ...p, [k]: e.target.value }));

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setV(empty); // never keep a typed credential around
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <form
          className="grid gap-4"
          noValidate
          autoComplete="off"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(
              createConnectorAction,
              {
                projectId,
                name: v.name,
                baseUrl: v.baseUrl,
                specPath: v.specPath || null,
                authType: v.authType,
                authName: v.authName || null,
                credential: v.authType === "none" ? null : v.credential,
                allowedHosts: v.allowedHosts,
                callBudget: Number(v.callBudget),
              },
              { success: "Connected system saved. The credential is in the vault." },
            );
            if (ok) {
              setOpen(false);
              setV(empty);
              router.refresh();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Connect a client system</DialogTitle>
            <DialogDescription>Read-only: AI only sends read requests (GET and HEAD) to public https addresses, and never sees the key.</DialogDescription>
          </DialogHeader>
          <div className="grid max-h-[62vh] gap-4 overflow-y-auto pr-1">
            <FormField label="System name" htmlFor="cn-name" error={fieldErrors.name}>
              <Input id="cn-name" value={v.name} onChange={set("name")} placeholder="Agency CRM" autoFocus />
            </FormField>
            <FormField label="Base URL" htmlFor="cn-base" error={fieldErrors.baseUrl} hint="https only. Internal, private and metadata addresses are refused.">
              <Input id="cn-base" value={v.baseUrl} onChange={set("baseUrl")} placeholder="https://api.example.com/v1" inputMode="url" />
            </FormField>
            <FormField label="OpenAPI location" htmlFor="cn-spec" optional error={fieldErrors.specPath} hint="We also try /openapi.json, /swagger.json and other usual places.">
              <Input id="cn-spec" value={v.specPath} onChange={set("specPath")} placeholder="/openapi.json" />
            </FormField>
            <FormField label="Authentication" htmlFor="cn-auth">
              <select id="cn-auth" className={selectClass} value={v.authType} onChange={set("authType")}>
                {(Object.keys(AUTH_LABELS) as Auth[]).map((a) => (
                  <option key={a} value={a}>
                    {AUTH_LABELS[a]}
                  </option>
                ))}
              </select>
            </FormField>
            {(v.authType === "header" || v.authType === "query") && (
              <FormField label={v.authType === "header" ? "Header name" : "Parameter name"} htmlFor="cn-authname" error={fieldErrors.authName}>
                <Input id="cn-authname" value={v.authName} onChange={set("authName")} placeholder={v.authType === "header" ? "X-API-Key" : "api_key"} />
              </FormField>
            )}
            {v.authType !== "none" && (
              <FormField label="Credential" htmlFor="cn-cred" error={fieldErrors.credential} hint="Stored encrypted. After saving, only the last 4 characters are ever shown.">
                <Input id="cn-cred" type="password" autoComplete="off" spellCheck={false} value={v.credential} onChange={set("credential")} />
              </FormField>
            )}
            <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
              <FormField label="Other allowed hosts" htmlFor="cn-hosts" optional error={fieldErrors.allowedHosts} hint="Comma-separated, e.g. docs.example.com">
                <Input id="cn-hosts" value={v.allowedHosts} onChange={set("allowedHosts")} />
              </FormField>
              <FormField label="Request budget" htmlFor="cn-budget" error={fieldErrors.callBudget} hint="Per probe">
                <Input id="cn-budget" type="number" min={1} max={40} value={v.callBudget} onChange={set("callBudget")} />
              </FormField>
            </div>
            <FormAlert message={Object.keys(fieldErrors).length ? null : formError} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !v.name.trim() || !v.baseUrl.trim() || (v.authType !== "none" && v.credential.length < 8)}>
              {pending && <Spinner data-icon="inline-start" />}
              Save connection
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ConnectorActions({
  projectId,
  connectorId,
  name,
  status,
  authType,
  hasActiveCredential,
  probing,
}: {
  projectId: string;
  connectorId: string;
  name: string;
  status: "active" | "disabled";
  authType: Auth;
  hasActiveCredential: boolean;
  probing: boolean;
}) {
  const router = useRouter();
  const prober = useActionRunner();
  const toggler = useActionRunner();
  const revoker = useActionRunner();
  const setter = useActionRunner();
  const [credOpen, setCredOpen] = useState(false);
  const [cred, setCred] = useState("");
  const needsCred = authType !== "none" && !hasActiveCredential;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        disabled={prober.pending || probing || status !== "active" || needsCred}
        aria-disabled={prober.pending || probing || status !== "active" || needsCred || undefined}
        title={needsCred ? "Add a credential first" : status !== "active" ? "Enable the connection first" : undefined}
        onClick={async () => {
          const res = await prober.run(startProbeAction, { connectorId, projectId }, { success: "Check started" });
          if (res) router.push(`/projects/${projectId}/runs/${res.runId}`);
        }}
      >
        {prober.pending && <Spinner data-icon="inline-start" />}
        {probing ? "Checking…" : "Check now"}
      </Button>
      {authType !== "none" && (
        <Dialog
          open={credOpen}
          onOpenChange={(o) => {
            setCredOpen(o);
            if (!o) setCred("");
          }}
        >
          <DialogTrigger asChild>
            <Button size="sm" variant="quiet">
              {hasActiveCredential ? "Rotate credential" : "Add credential"}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <form
              className="grid gap-4"
              autoComplete="off"
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await setter.run(setConnectorCredentialAction, { connectorId, projectId, credential: cred }, { success: "Credential stored in the vault" });
                if (ok) {
                  setCredOpen(false);
                  setCred("");
                  router.refresh();
                }
              }}
            >
              <DialogHeader>
                <DialogTitle>{hasActiveCredential ? `Rotate the ${name} credential` : `Add a credential for ${name}`}</DialogTitle>
                <DialogDescription>The new value replaces the old one immediately. Nobody, including you, can view it after saving.</DialogDescription>
              </DialogHeader>
              <FormField label="Credential" htmlFor="rot-cred" error={setter.fieldErrors.credential}>
                <Input id="rot-cred" type="password" autoComplete="off" spellCheck={false} value={cred} onChange={(e) => setCred(e.target.value)} autoFocus />
              </FormField>
              <FormAlert message={Object.keys(setter.fieldErrors).length ? null : setter.formError} />
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setCredOpen(false)} disabled={setter.pending}>
                  Cancel
                </Button>
                <Button type="submit" variant="node" disabled={setter.pending || cred.length < 8}>
                  {setter.pending && <Spinner data-icon="inline-start" />}
                  Save to vault
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {hasActiveCredential && (
        <ConfirmDialog
          title={`Revoke the ${name} credential?`}
          description="AI can no longer reach this system until someone adds a new key. This cannot be undone, and the audit log records it."
          confirmLabel="Revoke"
          destructive
          onConfirm={async () => {
            const ok = await revoker.run(revokeConnectorCredentialAction, { connectorId, projectId }, { success: "Credential revoked" });
            if (ok) router.refresh();
            return Boolean(ok);
          }}
          trigger={
            <Button size="sm" variant="quiet" className="text-bad">
              Revoke
            </Button>
          }
        />
      )}
      <Button
        size="sm"
        variant="quiet"
        disabled={toggler.pending}
        onClick={async () => {
          const ok = await toggler.run(
            updateConnectorAction,
            { connectorId, projectId, status: status === "active" ? "disabled" : "active", allowedHosts: undefined },
            { success: status === "active" ? "Connection disabled" : "Connection enabled" },
          );
          if (ok) router.refresh();
        }}
      >
        {status === "active" ? "Disable" : "Enable"}
      </Button>
    </div>
  );
}
