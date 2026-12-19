"use client";

import { Ban, Check, CircleAlert, CircleCheck, Copy, Link2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { EmptyState } from "@/components/shell/empty-state";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { UserAvatar } from "@/components/shell/user-avatar";
import { useAction } from "@/modules/exports/components/use-action";
import { OutputList, OutputRow, dayText, whenText } from "@/modules/exports/components/output-row";
import { createShareLinkAction, revokeShareLinkAction } from "../actions";
import type { ShareLinkDTO } from "../service";

export interface ShareableDocument {
  id: string;
  title: string;
  /** Only a proposal's client document can carry commercial terms (an SRS never does). */
  kind: "srs" | "proposal" | "blueprint";
  /** Client documents: false when the document's setup leaves pricing out (no priced link can be made). */
  pricingIncluded?: boolean;
  docKind?: "brief" | "proposal";
  versions: { id: string; label: string; current: boolean }[];
  demos: { id: string; label: string; versionId: string }[];
}

/** Status words (DIRECTION-V3 §4.4). A revoked link is a person's decision, not an error: neutral, not red. */
const STATUS: Record<ShareLinkDTO["status"], { label: string; tone: StatusTone }> = {
  active: { label: "Open", tone: "ok" },
  expired: { label: "Expired", tone: "neutral" },
  revoked: { label: "Revoked", tone: "neutral" },
};

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-meta text-ink-2">{hint}</p>}
    </div>
  );
}

/** A switch row: label · one sentence · the switch at the end (the whole label is the target). */
function SwitchRow({ id, title, hint, checked, onChange }: { id: string; title: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex min-h-14 items-center justify-between gap-4 border-t border-line py-3 first:border-0 first:pt-0">
      <Label htmlFor={id} className="flex min-w-0 cursor-pointer flex-col items-start gap-0.5 leading-[1.4]">
        <span className="text-ui font-semibold text-ink">{title}</span>
        <span className="text-meta font-normal text-ink-2">{hint}</span>
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

export function ShareDialog({ projectId, documents, canSharePricing, disabled }: { projectId: string; documents: ShareableDocument[]; canSharePricing: boolean; disabled?: boolean }) {
  const { run, pending, error, setError } = useAction();
  const [open, setOpen] = useState(false);
  const [docId, setDocId] = useState(documents[0]?.id ?? "");
  const doc = documents.find((d) => d.id === docId);
  const [versionId, setVersionId] = useState(doc?.versions.find((v) => v.current)?.id ?? doc?.versions[0]?.id ?? "");
  const [audience, setAudience] = useState<"client" | "client_priced">("client");
  const [days, setDays] = useState("30");
  const [recipientName, setRecipientName] = useState("");
  const [recipientEmail, setRecipientEmail] = useState("");
  const [requireEmailCode, setRequireEmailCode] = useState(true);
  const [includePdf, setIncludePdf] = useState(true);
  const [demoId, setDemoId] = useState<string>("none");
  const [ackWarnings, setAckWarnings] = useState(false);
  const [created, setCreated] = useState<{ url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  // "It stops working on …": counted from when the dialog was first rendered (stable across re-renders).
  const [now] = useState(() => Date.now());
  const priceWarnings = error?.fieldErrors?.priceWarnings ?? [];
  const demos = doc?.demos.filter((d) => d.versionId === versionId) ?? [];

  const reset = () => {
    setCreated(null);
    setCopied(false);
    setAckWarnings(false);
    setError(null);
  };

  const submit = async () => {
    const r = await run(
      createShareLinkAction,
      {
        projectId,
        documentId: docId,
        versionId,
        audience: doc?.kind === "proposal" && doc.pricingIncluded !== false ? audience : "client",
        expiresInDays: Number(days),
        recipientName,
        recipientEmail,
        requireEmailCode,
        includePdf,
        demoId: demoId === "none" ? null : demoId,
        acknowledgePriceWarnings: ackWarnings,
      },
      { silentError: true },
    );
    if (r.ok) setCreated({ url: r.data.url });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" disabled={disabled || documents.length === 0}>
          <Link2 data-icon="inline-start" aria-hidden /> Share with client
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle>Client link ready</DialogTitle>
              <DialogDescription>Copy it now. For safety the portal does not keep the full link, so this is the only time you can see it.</DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-2">
              <Input readOnly value={created.url} aria-label="Client link" className="tabular text-ui" onFocus={(e) => e.currentTarget.select()} />
              <Button
                variant="outline"
                onClick={async () => {
                  await navigator.clipboard.writeText(created.url);
                  setCopied(true);
                }}
              >
                {copied ? <Check data-icon="inline-start" aria-hidden /> : <Copy data-icon="inline-start" aria-hidden />} {copied ? "Copied" : "Copy link"}
              </Button>
            </div>
            <p className="text-meta text-ink-2" aria-live="polite">
              {copied ? "On your clipboard. Send it to the client from your own mail." : "The client reads it in the browser, with no account."}
            </p>
            <DialogFooter>
              <Button onClick={() => setOpen(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Share an agreed version with the client</DialogTitle>
              <DialogDescription>The link shows exactly this version, without internal notes. When the client confirms they have read it, we record which version they saw.</DialogDescription>
            </DialogHeader>
            <div className="max-h-[60dvh] space-y-5 overflow-y-auto pr-1">
              <Field id="sh-doc" label="Document">
                <Select
                  value={docId}
                  onValueChange={(v) => {
                    setDocId(v);
                    const d = documents.find((x) => x.id === v);
                    setVersionId(d?.versions.find((x) => x.current)?.id ?? d?.versions[0]?.id ?? "");
                    setDemoId("none");
                  }}
                >
                  <SelectTrigger id="sh-doc" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {documents.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="sh-version" label="Agreed version">
                  <Select value={versionId} onValueChange={setVersionId}>
                    <SelectTrigger id="sh-version" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {doc?.versions.map((v) => (
                        <SelectItem key={v.id} value={v.id}>
                          {v.label}
                          {v.current ? " (latest)" : " (replaced)"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field id="sh-days" label="Link works for" hint={`It stops working on ${dayText(new Date(now + Number(days) * 86_400_000), Intl.DateTimeFormat().resolvedOptions().timeZone)}.`}>
                  <Select value={days} onValueChange={setDays}>
                    <SelectTrigger id="sh-days" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {["7", "14", "30", "60", "90"].map((d) => (
                        <SelectItem key={d} value={d}>
                          {d} days
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field id="sh-name" label="Recipient name">
                  <Input id="sh-name" value={recipientName} onChange={(e) => setRecipientName(e.target.value)} placeholder="Imran Qureshi" />
                </Field>
                <Field id="sh-email" label="Recipient email" hint="When set, only this person can confirm they read it.">
                  <Input id="sh-email" type="email" value={recipientEmail} onChange={(e) => setRecipientEmail(e.target.value)} placeholder="owner@client.com" />
                </Field>
              </div>
              {demos.length > 0 && (
                <Field id="sh-demo" label="Include an interactive demo">
                  <Select value={demoId} onValueChange={setDemoId}>
                    <SelectTrigger id="sh-demo" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No demo</SelectItem>
                      {demos.map((d) => (
                        <SelectItem key={d.id} value={d.id}>
                          {d.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <div className="border-t border-line-strong pt-3">
                <SwitchRow id="sh-verify" title="Check the reader’s email" hint="We email a 6-digit code before their confirmation is recorded." checked={requireEmailCode} onChange={setRequireEmailCode} />
                <SwitchRow id="sh-pdf" title="Let them download the PDF" hint="The same PDF file every time, made once for this version." checked={includePdf} onChange={setIncludePdf} />
              </div>
              {canSharePricing && doc?.kind === "proposal" && doc.pricingIncluded !== false && (
                <fieldset className="border-t border-line-strong pt-3">
                  <legend className="float-left mb-1.5 w-full text-ui text-ink">Pricing</legend>
                  <RadioGroup value={audience} onValueChange={(v) => setAudience(v as "client" | "client_priced")} className="clear-both block gap-0">
                    {(["client", "client_priced"] as const).map((a) => (
                      <div key={a} className="flex items-start gap-3 border-t border-line py-2.5 first:border-0 first:pt-0">
                        <RadioGroupItem id={`sh-aud-${a}`} value={a} className="mt-[0.3rem]" />
                        <Label htmlFor={`sh-aud-${a}`} className="flex min-w-0 cursor-pointer flex-col items-start gap-0.5 leading-[1.4]">
                          <span className="text-ui font-semibold text-ink">{a === "client" ? "Without pricing" : "Include the prices and terms"}</span>
                          <span className="text-meta font-normal text-ink-2">{a === "client" ? "The usual choice for client links." : "Only people allowed to share prices can choose this. It is recorded in the audit log."}</span>
                        </Label>
                      </div>
                    ))}
                  </RadioGroup>
                </fieldset>
              )}
              {priceWarnings.length > 0 && (
                <div role="alert" className="space-y-2 border-t border-line-strong pt-3">
                  <p className="flex items-center gap-1.5 text-ui font-semibold text-wait-ink">
                    <TriangleAlert className="size-4 shrink-0" aria-hidden /> Some text in this version looks like prices
                  </p>
                  <ul className="list-disc space-y-1 pl-5 text-meta text-ink">
                    {priceWarnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                  <div className="flex items-start gap-3 text-meta text-ink">
                    <Checkbox id="sh-ack-warnings" checked={ackWarnings} onCheckedChange={(v) => setAckWarnings(v === true)} className="mt-0.5" />
                    <Label htmlFor="sh-ack-warnings" className="cursor-pointer text-meta leading-[1.45] font-normal">
                      These are domain amounts (for example an order total in the requirements), not our pricing. Share anyway.
                    </Label>
                  </div>
                </div>
              )}
              {error && priceWarnings.length === 0 && (
                <p role="alert" className="flex items-center gap-1.5 text-meta text-bad-ink">
                  <CircleAlert className="size-4 shrink-0" aria-hidden /> {error.message}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button onClick={submit} disabled={pending || !versionId || (priceWarnings.length > 0 && !ackWarnings)}>
                {pending && <Spinner data-icon="inline-start" />} {pending ? "Making the link…" : "Make the link"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RevokeButton({ projectId, link }: { projectId: string; link: ShareLinkDTO }) {
  const { run } = useAction();
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog
      title={`Revoke the link for ${link.recipientName || "this client"}?`}
      description={`It stops working at once for ${link.documentTitle} ${link.versionLabel}. Confirmations already recorded stay on file. You can't undo this, but you can make a new link.`}
      confirmLabel="Revoke link"
      destructive
      onConfirm={async () => (await run(revokeShareLinkAction, { projectId, linkId: link.id, reason }, { success: "Link revoked." })).ok}
      trigger={
        <Button variant="danger">
          <Ban data-icon="inline-start" aria-hidden /> Revoke
        </Button>
      }
    >
      <div className="space-y-1.5">
        <Label htmlFor={`revoke-${link.id}`}>
          Why <span className="font-normal text-ink-2">(optional)</span>
        </Label>
        <Textarea id={`revoke-${link.id}`} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Sent to the wrong contact" />
      </div>
    </ConfirmDialog>
  );
}

/** Client links in the shared row anatomy: the client's face · document and version · what happened as a sentence · status · Revoke. */
export function ShareLinkList({ projectId, links, timeZone, readOnly }: { projectId: string; links: ShareLinkDTO[]; timeZone: string; readOnly: boolean }) {
  if (links.length === 0) {
    return (
      <EmptyState
        compact
        icon={Link2}
        hue="blue"
        title="No client links yet"
        description="Share an agreed version. The client reads it in the browser with no account, downloads the PDF and confirms they have read it."
      />
    );
  }
  return (
    <OutputList label="Client links">
      {links.map((l) => {
        const who = l.recipientName || l.recipientEmail || "the client";
        const ended = l.status === "revoked" && l.revokedAt ? `Revoked ${dayText(l.revokedAt, timeZone)}` : `${l.status === "expired" ? "Expired" : "Open until"} ${dayText(l.expiresAt, timeZone)}`;
        const seen = l.viewCount === 0 ? "Not opened yet" : `Opened ${l.viewCount} ${l.viewCount === 1 ? "time" : "times"}${l.lastViewedAt ? `, last ${whenText(l.lastViewedAt, timeZone)}` : ""}`;
        return (
          <OutputRow
            key={l.id}
            lead={<UserAvatar name={who} size="md" />}
            title={
              <>
                For {who} <span className="font-normal text-ink-2">· {l.versionLabel}</span>
              </>
            }
            sentence={
              <>
                <span className="tabular">
                  <span title={l.documentTitle}>{l.documentNumber}</span> · {ended} · {seen}
                </span>
                <span className="mt-0.5 block text-meta text-ink-3">
                  Shared by {l.createdByName}
                  {l.audience === "client_priced" && " · with pricing"}
                  {l.hasDemo && " · demo included"}
                  {l.requireEmailCode && " · email code required"} · link ending …{l.tokenHint}
                </span>
              </>
            }
            status={<StatusBadge tone={STATUS[l.status].tone}>{STATUS[l.status].label}</StatusBadge>}
            actions={l.status === "active" && !readOnly ? <RevokeButton projectId={projectId} link={l} /> : undefined}
          >
            {l.status === "revoked" && l.revokeReason && <p className="mt-1 text-meta text-ink-2">Why: {l.revokeReason}</p>}
            {l.acknowledgements.length > 0 && (
              <ul className="mt-2.5 space-y-1.5" aria-label="Read and confirmed">
                {l.acknowledgements.map((a) => (
                  <li key={a.id} className="flex items-start gap-2.5 rounded-[var(--r-tile)] bg-ok-bg px-3 py-2 text-ui text-ink">
                    <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok-ink" aria-hidden />
                    <span className="min-w-0">
                      <span className="font-semibold">
                        {a.signerName}
                        {a.signerTitle ? `, ${a.signerTitle}` : ""}
                      </span>{" "}
                      confirmed they read this version on <span className="tabular">{whenText(a.acknowledgedAt, timeZone)}</span>.
                      <span className="block text-meta text-ink-2">
                        {a.signerEmail} · {a.emailVerified ? "email checked with a code" : "email not checked"} · fingerprint {a.contentHash.slice(0, 12)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </OutputRow>
        );
      })}
    </OutputList>
  );
}
