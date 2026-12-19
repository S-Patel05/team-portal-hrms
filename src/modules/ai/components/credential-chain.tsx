"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, GripVertical, KeyRound, MoreHorizontal, Pause, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { FormAlert, FormField, selectClass, useActionRunner } from "@/modules/clients/components/form-bits";
import { cn } from "@/lib/utils";
import {
  createCredentialAction,
  removeCredentialAction,
  reorderCredentialsAction,
  rotateCredentialKeyAction,
  setCredentialEnabledAction,
  testChainAction,
  testCredentialAction,
  updateCredentialAction,
} from "../actions";
import {
  AI_CREDENTIAL_TYPES,
  AI_TASKS,
  CREDENTIAL_TYPE_LABELS,
  KEY_HINTS,
  MAPPED_TASK_KEYS,
  PROVIDER_DEFAULT_MODELS,
  PROVIDER_LABELS,
  credentialFamily,
  formatMicros,
  isCompatibleType,
  microsToUsd,
  type AiCredentialType,
  type AiProviderName,
  type CredentialModelMap,
} from "../types";

/** Serializable view of one chain credential (from `listCredentials`). */
export interface ChainRowView {
  id: string;
  type: AiCredentialType;
  label: string;
  enabled: boolean;
  state: "working" | "untested" | "testing" | "paused" | "needs_attention" | "cooling" | "capped" | "failed";
  stateDetail: string | null;
  last4: string;
  keyVersion: number;
  baseUrl: string | null;
  authHeader: string | null;
  modelMap: CredentialModelMap;
  defaultModel: string | null;
  monthlyCapMicros: number;
  monthSpentMicros: number;
  coolingUntil: string | null;
  testMessage: string | null;
}

export interface ChainCheckView {
  status: "untested" | "testing" | "ok" | "failed";
  message: string | null;
  attempts: { label: string; outcome: string; message: string }[];
}

export interface ChainModelOption {
  provider: AiProviderName;
  modelId: string;
  label: string;
}

const STATE: Record<ChainRowView["state"], { tone: StatusTone; word: string }> = {
  working: { tone: "success", word: "Working" },
  untested: { tone: "neutral", word: "Not tested" },
  testing: { tone: "info", word: "Testing" },
  paused: { tone: "muted", word: "Paused" },
  needs_attention: { tone: "danger", word: "Needs attention" },
  cooling: { tone: "warning", word: "Cooling down" },
  capped: { tone: "warning", word: "Cap reached" },
  failed: { tone: "danger", word: "Test failed" },
};

function modelsLine(c: ChainRowView): string {
  const provider = credentialFamily(c.type);
  const fallback = c.defaultModel || (isCompatibleType(c.type) ? "" : PROVIDER_DEFAULT_MODELS[provider]);
  const mapped = MAPPED_TASK_KEYS.map((k) => c.modelMap[k]).filter(Boolean) as string[];
  const distinct = [...new Set(mapped)];
  if (distinct.length === 0) return fallback ? `task models, else ${fallback}` : "task models";
  if (distinct.length === 1 && mapped.length === MAPPED_TASK_KEYS.length) return distinct[0];
  return `${distinct.join(", ")}${mapped.length < MAPPED_TASK_KEYS.length ? " + task models" : ""}`;
}

/**
 * The credential chain (AIP-01) as an ordered ledger: drag a row by its grip (or focus the grip and
 * use the arrow keys) to change the order the engine tries keys in. Each row shows provider, masked
 * key, models, this month's spend against its cap and a state word; Test, Pause and the More menu
 * are the row's quiet actions. Rows refresh by themselves while a test is running.
 */
export function CredentialChain({
  credentials,
  models,
  check,
  canManage,
  canManageKeys,
  compatibleEnabled,
}: {
  credentials: ChainRowView[];
  models: ChainModelOption[];
  check: ChainCheckView | null;
  /** `ai.manage`: order, pause, models, caps, tests. */
  canManage: boolean;
  /** `ai.manage` + `vault.manage`: add, replace or remove keys, change an endpoint's URL. */
  canManageKeys: boolean;
  /** The server allows the compatible-endpoint type (AI_COMPATIBLE_ENDPOINTS). */
  compatibleEnabled: boolean;
}) {
  const router = useRouter();
  const serverOrder = credentials.map((c) => c.id).join(",");
  // A local order (while dragging / until the server confirms) applies only to the server order it
  // was made from; once the refreshed list arrives, the server's order wins again.
  const [local, setLocal] = useState<{ base: string; ids: string[] } | null>(null);
  const order = local && local.base === serverOrder ? local.ids : credentials.map((c) => c.id);
  const setOrder = (ids: string[]) => setLocal({ base: serverOrder, ids });
  const [dragId, setDragId] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const reorder = useActionRunner();
  const chainTest = useActionRunner();
  const byId = useMemo(() => new Map(credentials.map((c) => [c.id, c])), [credentials]);

  const busy = credentials.some((c) => c.state === "testing") || check?.status === "testing";
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => router.refresh(), 2000);
    return () => clearInterval(t);
  }, [busy, router]);

  const rows = order.map((id) => byId.get(id)).filter(Boolean) as ChainRowView[];

  async function commit(next: string[], moved: string) {
    setOrder(next);
    const c = byId.get(moved);
    if (c) setAnnounce(`${c.label} moved to position ${next.indexOf(moved) + 1} of ${next.length}.`);
    const ok = await reorder.run(reorderCredentialsAction, { ids: next }, {});
    if (!ok) setLocal(null);
    router.refresh();
  }

  function move(id: string, delta: number) {
    const i = order.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= order.length) return;
    const next = [...order];
    next.splice(i, 1);
    next.splice(j, 0, id);
    void commit(next, id);
  }

  return (
    <div className="grid gap-4">
      <p className="text-cell text-ink-muted">
        Add API keys from console.anthropic.com, platform.openai.com, aistudio.google.com and console.x.ai. Order them; AI moves to the next key when one runs out.
      </p>

      {rows.length === 0 ? (
        <div className="rounded-md border border-dashed border-line-strong px-4 py-6 text-center">
          <p className="text-body text-ink">No API keys yet.</p>
          <p className="mt-1 text-cell text-ink-muted">Until you add one, this copy of the portal runs in practice mode. On the live site, AI jobs wait for a key.</p>
        </div>
      ) : (
        <ol className="grid" aria-label="AI keys, in the order they are tried">
          {rows.map((c, i) => (
            <li
              key={c.id}
              onDragOver={(e) => {
                if (!dragId || dragId === c.id) return;
                e.preventDefault();
                const from = order.indexOf(dragId);
                const to = order.indexOf(c.id);
                if (from === to) return;
                const next = [...order];
                next.splice(from, 1);
                next.splice(to, 0, dragId);
                setOrder(next);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragId) void commit(order, dragId);
                setDragId(null);
              }}
              className={cn("grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 border-t border-line py-3 first:border-0 first:pt-0 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-center", dragId === c.id && "opacity-50")}
            >
              <div className="flex items-center gap-1 pt-0.5 md:pt-0">
                {canManage && rows.length > 1 ? (
                  <button
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      setDragId(c.id);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", c.id);
                    }}
                    onDragEnd={() => {
                      if (dragId && order.join(",") !== serverOrder) void commit(order, dragId);
                      setDragId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowUp") {
                        e.preventDefault();
                        move(c.id, -1);
                      } else if (e.key === "ArrowDown") {
                        e.preventDefault();
                        move(c.id, 1);
                      }
                    }}
                    aria-label={`Reorder ${c.label}, position ${i + 1} of ${rows.length}. Use the up and down arrow keys.`}
                    className="grid size-8 cursor-grab place-items-center rounded-sm text-ink-muted outline-none fine:hover:bg-wash-2 fine:hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:cursor-grabbing coarse:size-11"
                  >
                    <GripVertical className="size-4" aria-hidden />
                  </button>
                ) : null}
                <span className="tabular w-5 text-center text-cell text-ink-muted" aria-hidden>
                  {i + 1}
                </span>
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="truncate text-body text-ink">{c.label}</span>
                  <StatusBadge tone={STATE[c.state].tone} size="sm">
                    {STATE[c.state].word}
                  </StatusBadge>
                </div>
                <p className="mt-0.5 text-cell text-ink-muted">
                  <span className="tabular">
                    {CREDENTIAL_TYPE_LABELS[c.type]} · ····{c.last4} · {modelsLine(c)}
                    {c.monthlyCapMicros > 0 ? ` · ${formatMicros(c.monthSpentMicros)} of ${formatMicros(c.monthlyCapMicros)} this month` : c.monthSpentMicros > 0 ? ` · ${formatMicros(c.monthSpentMicros)} this month` : ""}
                  </span>
                </p>
                {c.state !== "working" && (c.stateDetail || (c.state === "failed" && c.testMessage)) && <p className={cn("mt-0.5 text-cell", c.state === "needs_attention" || c.state === "failed" ? "text-bad" : "text-ink-muted")}>{c.stateDetail ?? c.testMessage}</p>}
              </div>
              {canManage && <CredentialActions c={c} index={i} count={rows.length} models={models} canManageKeys={canManageKeys} compatibleEnabled={compatibleEnabled} onMove={(d) => move(c.id, d)} />}
            </li>
          ))}
        </ol>
      )}
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      {canManage && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
          {canManageKeys && (
            <Button size="sm" variant="outline" onClick={() => setAddOpen(true)}>
              <Plus data-icon="inline-start" />
              Add API key
            </Button>
          )}
          {rows.length > 0 && (
            <Button
              size="sm"
              variant="quiet"
              disabled={chainTest.pending || check?.status === "testing"}
              onClick={async () => {
                const ok = await chainTest.run(testChainAction, {}, { success: "Key test started" });
                if (ok) router.refresh();
              }}
            >
              {(chainTest.pending || check?.status === "testing") && <Spinner data-icon="inline-start" />}
              Test chain
            </Button>
          )}
          {check && check.status === "ok" && (
            <p className="min-w-0 text-cell text-ink-muted" role="status">
              Last chain test: {check.message}
            </p>
          )}
        </div>
      )}
      {canManage && check && check.status === "failed" && (
        <div role="status" className="-mt-1 grid gap-1">
          <p className="text-cell text-bad-ink">{check.attempts.length ? "Last test: no key answered." : `Last test: ${check.message}`}</p>
          {check.attempts.length > 0 && (
            <ul className="grid gap-0.5 text-cell text-ink-muted">
              {check.attempts.map((a, i) => (
                <li key={i}>
                  <span className="text-ink">{a.label}</span> · {a.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {canManageKeys && <CredentialDialog open={addOpen} onOpenChange={setAddOpen} models={models} canManageKeys compatibleEnabled={compatibleEnabled} />}
    </div>
  );
}

function CredentialActions({
  c,
  index,
  count,
  models,
  canManageKeys,
  compatibleEnabled,
  onMove,
}: {
  c: ChainRowView;
  index: number;
  count: number;
  models: ChainModelOption[];
  canManageKeys: boolean;
  compatibleEnabled: boolean;
  onMove: (delta: number) => void;
}) {
  const router = useRouter();
  const tester = useActionRunner();
  const toggler = useActionRunner();
  const remover = useActionRunner();
  const [editOpen, setEditOpen] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  return (
    <div className="col-start-2 mt-2 flex flex-wrap items-center gap-1 md:col-start-3 md:mt-0">
      <Button
        size="sm"
        variant="quiet"
        disabled={tester.pending || c.state === "testing"}
        onClick={async () => {
          const ok = await tester.run(testCredentialAction, { id: c.id }, {});
          if (ok) router.refresh();
        }}
      >
        {(tester.pending || c.state === "testing") && <Spinner data-icon="inline-start" />}
        Test
      </Button>
      <Button
        size="sm"
        variant="quiet"
        disabled={toggler.pending}
        onClick={async () => {
          const ok = await toggler.run(setCredentialEnabledAction, { id: c.id, enabled: !c.enabled }, { success: c.enabled ? `${c.label} paused.` : `${c.label} resumed.` });
          if (ok) router.refresh();
        }}
      >
        {c.enabled ? <Pause data-icon="inline-start" /> : <Play data-icon="inline-start" />}
        {c.enabled ? "Pause" : "Resume"}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${c.label}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setEditOpen(true)}>
            <Pencil />
            Edit models and cap
          </DropdownMenuItem>
          {canManageKeys && (
            <DropdownMenuItem onSelect={() => setKeyOpen(true)}>
              <KeyRound />
              Replace key
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={index === 0} onSelect={() => onMove(-1)}>
            <ArrowUp />
            Move up
          </DropdownMenuItem>
          <DropdownMenuItem disabled={index === count - 1} onSelect={() => onMove(1)}>
            <ArrowDown />
            Move down
          </DropdownMenuItem>
          {canManageKeys && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setRemoveOpen(true)}>
                <Trash2 />
                Remove
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <CredentialDialog open={editOpen} onOpenChange={setEditOpen} models={models} initial={c} canManageKeys={canManageKeys} compatibleEnabled={compatibleEnabled} />
      {canManageKeys && <ReplaceKeyDialog open={keyOpen} onOpenChange={setKeyOpen} c={c} />}
      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title={`Remove “${c.label}” from the chain?`}
        description="The portal stops using this key at once. Past usage stays recorded against it. Revoke the key with the AI company too."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          const ok = await remover.run(removeCredentialAction, { id: c.id }, { success: `${c.label} removed.` });
          if (ok) router.refresh();
          return Boolean(ok);
        }}
      />
    </div>
  );
}

function ReplaceKeyDialog({ open, onOpenChange, c }: { open: boolean; onOpenChange: (o: boolean) => void; c: ChainRowView }) {
  const router = useRouter();
  const [key, setKey] = useState("");
  const saver = useActionRunner();
  const provider = credentialFamily(c.type);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setKey(""); // the pasted key never outlives the dialog
      }}
    >
      <DialogContent>
        <form
          className="grid gap-4"
          autoComplete="off"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await saver.run(rotateCredentialKeyAction, { id: c.id, apiKey: key }, { success: "Key replaced; testing it now." });
            setKey("");
            if (ok) {
              onOpenChange(false);
              router.refresh();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Replace the key for “{c.label}”</DialogTitle>
            <DialogDescription>The current key (····{c.last4}) stops being used immediately. The new one is sealed to the worker, tested, and only its last four characters are shown.</DialogDescription>
          </DialogHeader>
          <FormField label={isCompatibleType(c.type) ? "Token" : "API key"} htmlFor={`rk-${c.id}`} error={saver.fieldErrors.apiKey}>
            <Input id={`rk-${c.id}`} type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder={isCompatibleType(c.type) ? "" : KEY_HINTS[provider].placeholder} autoFocus />
          </FormField>
          <FormAlert message={Object.keys(saver.fieldErrors).length ? null : saver.formError} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saver.pending}>
              Cancel
            </Button>
            <Button type="submit" variant="node" disabled={saver.pending || key.trim().length < 8}>
              {saver.pending && <Spinner data-icon="inline-start" />}
              Replace key
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface FormState {
  type: AiCredentialType;
  label: string;
  apiKey: string;
  baseUrl: string;
  authHeader: "x-api-key" | "bearer";
  modelMap: CredentialModelMap;
  defaultModel: string;
  monthlyCapUsd: string;
}

const TASK_LABEL = Object.fromEntries(AI_TASKS.map((t) => [t.key, t.label])) as Record<string, string>;

const blankForm = (type: AiCredentialType = "anthropic"): FormState => ({ type, label: "", apiKey: "", baseUrl: "", authHeader: "x-api-key", modelMap: {}, defaultModel: "", monthlyCapUsd: "0" });
const formFrom = (c: ChainRowView): FormState => ({
  type: c.type,
  label: c.label,
  apiKey: "",
  baseUrl: c.baseUrl ?? "",
  authHeader: c.authHeader === "bearer" ? "bearer" : "x-api-key",
  modelMap: { ...c.modelMap },
  defaultModel: c.defaultModel ?? "",
  monthlyCapUsd: String(microsToUsd(c.monthlyCapMicros)),
});

/**
 * Add (type, name, key, models, cap) or edit (everything but the key and type) one credential.
 * The form lives inside the dialog content, which unmounts on close: the pasted key never outlives
 * the dialog and every opening starts from fresh values.
 */
function CredentialDialog({
  open,
  onOpenChange,
  models,
  initial,
  canManageKeys,
  compatibleEnabled,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  models: ChainModelOption[];
  initial?: ChainRowView;
  canManageKeys: boolean;
  compatibleEnabled: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <CredentialForm models={models} initial={initial} canManageKeys={canManageKeys} compatibleEnabled={compatibleEnabled} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function CredentialForm({
  models,
  initial,
  canManageKeys,
  compatibleEnabled,
  onDone,
}: {
  models: ChainModelOption[];
  initial?: ChainRowView;
  canManageKeys: boolean;
  compatibleEnabled: boolean;
  onDone: () => void;
}) {
  const router = useRouter();
  const [v, setV] = useState<FormState>(() => (initial ? formFrom(initial) : blankForm()));
  const { run, pending, fieldErrors, formError } = useActionRunner();
  const blank = blankForm;
  const provider = credentialFamily(v.type);
  const compatible = isCompatibleType(v.type);
  const options = models.filter((m) => m.provider === provider);
  const id = initial ? `cred-${initial.id}` : "cred-new";
  // A compatible endpoint's token never follows a new URL: changing the URL asks for the token again.
  const urlChanged = Boolean(initial) && compatible && v.baseUrl.trim() !== (initial?.baseUrl ?? "");
  const needsKey = !initial || urlChanged;
  const types = AI_CREDENTIAL_TYPES.filter((t) => !isCompatibleType(t) || compatibleEnabled || t === initial?.type);

  return (
        <form
          className="grid gap-4"
          autoComplete="off"
          onSubmit={async (e) => {
            e.preventDefault();
            const common = {
              label: v.label,
              baseUrl: compatible ? v.baseUrl : null,
              authHeader: v.type === "anthropic_compatible" ? v.authHeader : null,
              modelMap: v.modelMap,
              defaultModel: v.defaultModel || null,
              monthlyCapUsd: Number(v.monthlyCapUsd || 0),
            };
            const ok = initial
              ? await run(updateCredentialAction, { id: initial.id, ...common, ...(urlChanged ? { apiKey: v.apiKey } : {}) }, { success: urlChanged ? "Endpoint and token saved; testing it now." : "Credential saved." })
              : await run(createCredentialAction, { type: v.type, apiKey: v.apiKey, ...common }, { success: "Key saved to the vault; testing it now." });
            if (ok) {
              onDone();
              router.refresh();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{initial ? `Edit “${initial.label}”` : "Add an API key"}</DialogTitle>
            <DialogDescription>
              {initial
                ? compatible
                  ? "Models per task, the monthly cap and the endpoint. Changing the URL asks for the token again."
                  : "Models per task and the monthly cap. To change the key itself, use Replace key."
                : "The key is encrypted so that only the background worker can use it; after saving only its last four characters are shown. It joins the end of the chain and is tested with a one-word request."}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Provider" htmlFor={`${id}-type`}>
              <select
                id={`${id}-type`}
                className={selectClass}
                value={v.type}
                disabled={Boolean(initial)}
                onChange={(e) => setV((p) => ({ ...blank(e.target.value as AiCredentialType), label: p.label, apiKey: p.apiKey, monthlyCapUsd: p.monthlyCapUsd }))}
              >
                {types.map((t) => (
                  <option key={t} value={t}>
                    {CREDENTIAL_TYPE_LABELS[t]}
                    {isCompatibleType(t) ? " (advanced)" : ""}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Name" htmlFor={`${id}-label`} error={fieldErrors.label}>
              <Input id={`${id}-label`} value={v.label} maxLength={80} onChange={(e) => setV((p) => ({ ...p, label: e.target.value }))} placeholder={`${PROVIDER_LABELS[provider]} main`} />
            </FormField>
          </div>

          {compatible && (
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
              <FormField label="Base URL" htmlFor={`${id}-url`} error={fieldErrors.baseUrl} hint="Your proxy's API root. Internal addresses are allowed here.">
                <Input
                  id={`${id}-url`}
                  value={v.baseUrl}
                  spellCheck={false}
                  disabled={Boolean(initial) && !canManageKeys}
                  onChange={(e) => setV((p) => ({ ...p, baseUrl: e.target.value }))}
                  placeholder={v.type === "anthropic_compatible" ? "https://llm-proxy.internal" : "https://llm-proxy.internal/v1"}
                />
              </FormField>
              {v.type === "anthropic_compatible" && (
                <FormField label="Send token as" htmlFor={`${id}-auth`}>
                  <select id={`${id}-auth`} className={selectClass} value={v.authHeader} onChange={(e) => setV((p) => ({ ...p, authHeader: e.target.value as FormState["authHeader"] }))}>
                    <option value="x-api-key">x-api-key</option>
                    <option value="bearer">Bearer</option>
                  </select>
                </FormField>
              )}
            </div>
          )}

          {needsKey && (
            <FormField label={urlChanged ? "Token for the new URL" : compatible ? "Token" : "API key"} htmlFor={`${id}-key`} error={fieldErrors.apiKey} hint={compatible ? undefined : `From ${provider === "anthropic" ? "console.anthropic.com" : provider === "openai" ? "platform.openai.com" : provider === "gemini" ? "aistudio.google.com" : "console.x.ai"}. API keys only: subscription sign-in is not supported.`}>
              <Input id={`${id}-key`} type="password" autoComplete="off" spellCheck={false} value={v.apiKey} onChange={(e) => setV((p) => ({ ...p, apiKey: e.target.value }))} placeholder={compatible ? "" : KEY_HINTS[provider].placeholder} />
            </FormField>
          )}

          <fieldset className="grid gap-3">
            <legend className="mb-1 text-ui font-medium text-ink">Models per task</legend>
            <p className="-mt-1 text-cell text-ink-muted">
              {compatible
                ? "The model ids this endpoint serves. Tasks left blank use the default model."
                : `“Task’s model” uses the model set for the task when that is a model of this provider, and the default model below when the chain fails over from another provider.`}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {MAPPED_TASK_KEYS.map((k) => (
                <FormField key={k} label={TASK_LABEL[k]} htmlFor={`${id}-m-${k}`} error={fieldErrors[`model_${k}`]}>
                  {compatible ? (
                    <Input id={`${id}-m-${k}`} value={v.modelMap[k] ?? ""} spellCheck={false} onChange={(e) => setV((p) => ({ ...p, modelMap: { ...p.modelMap, [k]: e.target.value } }))} />
                  ) : (
                    <select id={`${id}-m-${k}`} className={selectClass} value={v.modelMap[k] ?? ""} onChange={(e) => setV((p) => ({ ...p, modelMap: { ...p.modelMap, [k]: e.target.value } }))}>
                      <option value="">Task’s model</option>
                      {options.map((m) => (
                        <option key={m.modelId} value={m.modelId}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  )}
                </FormField>
              ))}
              <FormField label="Default model" htmlFor={`${id}-default`} error={fieldErrors.defaultModel} hint={compatible ? "Required." : undefined}>
                {compatible ? (
                  <Input id={`${id}-default`} value={v.defaultModel} spellCheck={false} onChange={(e) => setV((p) => ({ ...p, defaultModel: e.target.value }))} />
                ) : (
                  <select id={`${id}-default`} className={selectClass} value={v.defaultModel} onChange={(e) => setV((p) => ({ ...p, defaultModel: e.target.value }))}>
                    <option value="">{PROVIDER_DEFAULT_MODELS[provider]}</option>
                    {options
                      .filter((m) => m.modelId !== PROVIDER_DEFAULT_MODELS[provider])
                      .map((m) => (
                        <option key={m.modelId} value={m.modelId}>
                          {m.label}
                        </option>
                      ))}
                  </select>
                )}
              </FormField>
            </div>
          </fieldset>

          <FormField label="Monthly cap · USD" htmlFor={`${id}-cap`} error={fieldErrors.monthlyCapUsd} hint="0 means no limit. When it is reached, AI moves to the next key until the month ends.">
            <Input id={`${id}-cap`} type="number" min={0} step="1" inputMode="decimal" className="tabular sm:max-w-40" value={v.monthlyCapUsd} onChange={(e) => setV((p) => ({ ...p, monthlyCapUsd: e.target.value }))} />
          </FormField>

          <FormAlert message={Object.keys(fieldErrors).length ? null : formError} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" variant="node" disabled={pending || !v.label.trim() || (needsKey && v.apiKey.trim().length < 8)}>
              {pending && <Spinner data-icon="inline-start" />}
              {initial ? "Save" : "Save to vault"}
            </Button>
          </DialogFooter>
        </form>
  );
}
