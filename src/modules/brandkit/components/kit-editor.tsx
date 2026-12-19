"use client";

import { CircleAlert, CircleCheck, PencilLine, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { FileUpload } from "@/components/shell/file-upload";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { KeyValueGrid } from "@/components/shell/key-value-grid";
import { StickyActionBar } from "@/components/shell/sticky-action-bar";
import { cn } from "@/lib/utils";
import { useAction } from "@/modules/exports/components/use-action";
import { DOCUMENT_TIME_ZONES, type DocumentTimeZone } from "@/modules/exports/dates";
import { discardKitDraftAction, publishKitAction, removeKitAssetAction, saveKitDetailsAction, saveKitLegalAction, saveKitSignersAction, uploadKitAssetAction } from "../actions";
import { ASSET_SLOTS, ASSET_SLOT_INFO, legalToText, textToLegal, type AssetSlot, type KitDTO } from "../model";
import { AssetPreview } from "./kit-overview";

const STEPS = [
  { key: "details", label: "Company details" },
  { key: "assets", label: "Logo, seal and signature" },
  { key: "terms", label: "Terms and conditions" },
  { key: "review", label: "Review and publish" },
] as const;
type StepKey = (typeof STEPS)[number]["key"];

/** Field (§5.10): label above in UI type, help in Cell Muted, error in Bad with a slash glyph (`role="alert"`). */
function Field({ id, label, hint, error, optional, children }: { id: string; label: string; hint?: string; error?: string; optional?: boolean; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>
        {label}
        {optional && <span className="font-normal text-ink-muted">optional</span>}
      </Label>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="flex items-center gap-1.5 text-meta text-bad-ink">
          <CircleAlert className="size-4 shrink-0" aria-hidden /> {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-meta text-ink-2">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Signed-copy issuer choices (DOC-STYLE D10): candidates by work name; only the Owner may change the list. */
export interface IssuerOptions {
  candidates: { id: string; name: string; designation: string }[];
  canEdit: boolean;
}

/**
 * One-time setup flow for a draft kit version (DOC-01): details → assets → terms → review.
 * Each step saves on its own; publishing makes the version immutable and active. Steps run
 * as a row of 30px items on a rule, the form sits in one slab, and the step's primary is the
 * node in the sticky action bar (DIRECTION.md §5.12).
 */
export function KitEditor({ draft, problems, previousVersion, issuers }: { draft: KitDTO; problems: string[]; previousVersion: number | null; issuers: IssuerOptions }) {
  const [step, setStep] = useState<StepKey>("details");
  const stepIndex = STEPS.findIndex((s) => s.key === step);
  return (
    <div>
      <nav aria-label="Setup steps" className="-mx-4 overflow-x-auto border-b border-line px-4 md:mx-0 md:px-0">
        <ol className="flex min-w-max gap-1 pb-2">
          {STEPS.map((s, i) => {
            const done = i < stepIndex;
            const current = step === s.key;
            return (
              <li key={s.key}>
                <button
                  type="button"
                  onClick={() => setStep(s.key)}
                  aria-current={current ? "step" : undefined}
                  className={cn(
                    "flex h-[1.875rem] items-center gap-2 rounded-sm px-2.5 text-ui transition-colors duration-(--dur-ui) ease-out coarse:h-11",
                    current ? "bg-slab-2 text-ink" : "text-ink-muted fine:hover:bg-wash fine:hover:text-ink",
                  )}
                >
                  {done ? <CircleCheck className="size-4 text-ok-ink" aria-hidden /> : <span className="tabular text-meta text-ink-2">{i + 1}</span>}
                  {s.label}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
      <div className="mt-5">
        {step === "details" && <DetailsStep draft={draft} onNext={() => setStep("assets")} />}
        {step === "assets" && <AssetsStep draft={draft} issuers={issuers} onNext={() => setStep("terms")} />}
        {step === "terms" && <TermsStep draft={draft} onNext={() => setStep("review")} />}
        {step === "review" && <ReviewStep draft={draft} problems={problems} previousVersion={previousVersion} onEdit={(s) => setStep(s)} />}
      </div>
    </div>
  );
}

/** The step's slab: Sub title, one sentence, then the form. */
function StepSlab({ title, description, children, wide }: { title: string; description: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className="slab" aria-labelledby="kit-step-title">
      <div className="slab__head flex-col items-stretch gap-1">
        <h3 id="kit-step-title" className="text-section text-ink">
          {title}
        </h3>
        <p className="max-w-[68ch] text-body text-ink-muted">{description}</p>
      </div>
      <div className={cn("slab__body", !wide && "max-w-[40rem]")}>{children}</div>
    </section>
  );
}

function DetailsStep({ draft, onNext }: { draft: KitDTO; onNext: () => void }) {
  const { run, pending, fieldError, error } = useAction();
  const [v, setV] = useState({
    companyName: draft.companyName,
    legalEntityName: draft.legalEntityName,
    website: draft.website,
    email: draft.email,
    phone: draft.phone,
    location: draft.location,
    signatoryName: draft.signatoryName,
    signatoryTitle: draft.signatoryTitle,
    footerNote: draft.footerNote,
    proposalWhyUs: draft.proposalWhyUs,
    proposalCommitments: draft.proposalCommitments,
    pageSize: draft.pageSize,
    timeZone: (DOCUMENT_TIME_ZONES.some((z) => z.id === draft.timeZone) ? draft.timeZone : "America/New_York") as DocumentTimeZone,
  });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  const save = async () => {
    const r = await run(saveKitDetailsAction, v, { success: "Company details saved." });
    if (r.ok) onNext();
  };
  const text = (k: keyof typeof v, label: string, hint?: string, type = "text") => (
    <Field id={`kit-${k}`} label={label} hint={hint} error={fieldError(k)}>
      <Input id={`kit-${k}`} type={type} value={v[k]} onChange={set(k)} aria-invalid={Boolean(fieldError(k))} aria-describedby={fieldError(k) ? `kit-${k}-error` : hint ? `kit-${k}-hint` : undefined} />
    </Field>
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <StepSlab title="Company details" description="Printed on every cover, letterhead line, signature block and footer. Use the legal entity exactly as it appears in contracts.">
        <div className="grid gap-4 sm:grid-cols-2">
          {text("companyName", "Company name", "Shown on covers and in running footers.")}
          {text("legalEntityName", "Legal entity", "The contracting party named in the terms, exactly as registered.")}
          {text("website", "Website")}
          {text("email", "Contact email", undefined, "email")}
          {text("phone", "Phone")}
          {text("location", "Location")}
          {text("signatoryName", "Authorised signatory", "The person who signs for the company, by work name. Defaults to the Owner.")}
          {text("signatoryTitle", "Signatory title")}
          {draft.signatoryNote && (
            <p className="flex items-start gap-2 text-meta text-ink-2 sm:col-span-2">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-wait-ink" aria-hidden />
              {draft.signatoryNote}
            </p>
          )}
          <div className="sm:col-span-2">{text("footerNote", "Footer line", "One line under the letterhead and on acknowledgement receipts.")}</div>
          <div className="sm:col-span-2">
            <Field id="kit-proposalWhyUs" label="Proposal: why choose us" hint="First line: a short paragraph about your company. Each further line: one point. Leave empty for neutral default text." error={fieldError("proposalWhyUs")}>
              <Textarea id="kit-proposalWhyUs" rows={5} value={v.proposalWhyUs} onChange={(e) => setV({ ...v, proposalWhyUs: e.target.value })} aria-invalid={Boolean(fieldError("proposalWhyUs"))} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field id="kit-proposalCommitments" label="Proposal: how we deliver" hint="One commitment per line (review points, cadence, who does the work, what you need from the client). Leave empty for neutral default text." error={fieldError("proposalCommitments")}>
              <Textarea id="kit-proposalCommitments" rows={4} value={v.proposalCommitments} onChange={(e) => setV({ ...v, proposalCommitments: e.target.value })} aria-invalid={Boolean(fieldError("proposalCommitments"))} />
            </Field>
          </div>
        </div>
        <fieldset className="mt-5 border-t border-line pt-4">
          <legend className="float-left mb-2 w-full text-ui text-ink">Paper size</legend>
          <RadioGroup value={v.pageSize} onValueChange={(p) => setV({ ...v, pageSize: p as "letter" | "a4" })} className="clear-both flex flex-wrap gap-x-6 gap-y-2">
            {(["letter", "a4"] as const).map((p) => (
              <div key={p} className="flex min-h-7 items-center gap-2.5">
                <RadioGroupItem id={`kit-page-${p}`} value={p} />
                <Label htmlFor={`kit-page-${p}`} className="cursor-pointer text-body font-normal text-ink">
                  {p === "letter" ? "US Letter (US clients)" : "A4 (other regions)"}
                </Label>
              </div>
            ))}
          </RadioGroup>
        </fieldset>
        <div className="mt-5 border-t border-line pt-4">
          <Field id="kit-timeZone" label="Document time zone" hint="Dates printed on documents (issued, agreed, revision history) are calendar dates in this zone, wherever the server runs." error={fieldError("timeZone")}>
            <Select value={v.timeZone} onValueChange={(z) => setV({ ...v, timeZone: z as DocumentTimeZone })}>
              <SelectTrigger id="kit-timeZone" className="w-full" aria-describedby={fieldError("timeZone") ? "kit-timeZone-error" : "kit-timeZone-hint"}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DOCUMENT_TIME_ZONES.map((z) => (
                  <SelectItem key={z.id} value={z.id}>
                    {z.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
      </StepSlab>
      <StickyActionBar state={error ? <span className="text-bad">Couldn’t save the details · {error.message}</span> : pending ? "Saving…" : `Draft version ${draft.version} · step 1 of 4 · goes to the logo, seal and signature next`}>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending && <Spinner data-icon="inline-start" />} Save and continue
        </Button>
      </StickyActionBar>
    </form>
  );
}

function SignedCopyIssuers({ draft, issuers }: { draft: KitDTO; issuers: IssuerOptions }) {
  const { run, pending } = useAction();
  const [selected, setSelected] = useState<string[]>(draft.signedCopyIssuersDefault ? [] : draft.signedCopyIssuers.map((i) => i.id));
  const toggle = (id: string) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const current = draft.signedCopyIssuersDefault ? `${draft.signedCopyIssuers.map((i) => i.name).join(", ") || "The Owner"} (the Owner, by default)` : draft.signedCopyIssuers.map((i) => i.name).join(", ");
  return (
    <fieldset className="mt-6 border-t border-line-strong pt-4" aria-describedby="kit-issuers-hint">
      <legend className="float-left w-full text-ui text-ink">Who can issue signed copies</legend>
      <p id="kit-issuers-hint" className="clear-both mt-1 max-w-[68ch] text-meta text-ink-2">
        The signature and seal print only on agreed client copies requested by these people. Copies requested by anyone else keep the signature line blank. Leave everyone unticked to keep the
        default: the Owner only.
      </p>
      {issuers.canEdit ? (
        <>
          <ul className="ledger mt-3 border-t border-line">
            {issuers.candidates.map((c) => (
              <li key={c.id} className="flex min-h-10 items-center gap-3 py-1">
                <Checkbox id={`kit-issuer-${c.id}`} checked={selected.includes(c.id)} onCheckedChange={() => toggle(c.id)} />
                <Label htmlFor={`kit-issuer-${c.id}`} className="flex min-w-0 flex-1 cursor-pointer items-baseline gap-2 font-normal">
                  <span className="text-body text-ink">{c.name}</span>
                  {c.designation && <span className="truncate text-meta text-ink-2">{c.designation}</span>}
                </Label>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex justify-end">
            <Button variant="outline" size="sm" onClick={() => run(saveKitSignersAction, { employeeIds: selected }, { success: "Signed-copy issuers saved." })} disabled={pending}>
              {pending && <Spinner data-icon="inline-start" />} Save issuers
            </Button>
          </div>
        </>
      ) : (
        <p className="mt-3 text-body text-ink">
          {current}
          <span className="mt-1 block text-meta text-ink-2">Only the Owner can change who issues signed copies.</span>
        </p>
      )}
    </fieldset>
  );
}

function AssetsStep({ draft, issuers, onNext }: { draft: KitDTO; issuers: IssuerOptions; onNext: () => void }) {
  const { run, router } = useAction();
  const included = ASSET_SLOTS.filter((s) => draft.assets[s]).length;
  return (
    <div>
      <StepSlab
        wide
        title="Logo, seal and signature"
        description="PNG or JPEG only, so the same files work in PDF and Word. The signature and seal are printed only on agreed client copies, never on drafts or internal copies."
      >
        <ul className="ledger">
          {ASSET_SLOTS.map((slot: AssetSlot) => {
            const info = ASSET_SLOT_INFO[slot];
            const asset = draft.assets[slot];
            return (
              <li key={slot} className="grid gap-4 py-4 md:grid-cols-[minmax(0,1fr)_7.5rem] md:items-start">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <p className="text-body font-medium text-ink">{info.label}</p>
                    <span className="text-meta text-ink-2">{info.required ? "required" : "optional"}</span>
                    {asset && !info.required && (
                      <ConfirmDialog
                        title={`Remove the ${info.label.toLowerCase()}?`}
                        description="Exports made from the next published version will not include it. Earlier versions keep theirs."
                        confirmLabel="Remove"
                        destructive
                        onConfirm={async () => (await run(removeKitAssetAction, { slot }, { success: `${info.label} removed.` })).ok}
                        trigger={
                          <Button variant="ghost" size="xs" className="ml-auto">
                            Remove
                          </Button>
                        }
                      />
                    )}
                  </div>
                  <p className="mt-0.5 max-w-[68ch] text-meta text-ink-2">{info.hint}</p>
                  <FileUpload
                    className="mt-3 max-w-[32rem]"
                    action={uploadKitAssetAction}
                    accept="image/png,image/jpeg"
                    maxBytes={4 * 1024 * 1024}
                    extraFields={{ slot }}
                    label={asset ? `Replace ${info.label.toLowerCase()}` : `Upload ${info.label.toLowerCase()}`}
                    hint="PNG or JPEG · up to 4 MB"
                    onUploaded={() => router.refresh()}
                  />
                </div>
                <AssetPreview src={asset?.previewDataUrl} alt={`${info.label} preview`} className="md:justify-self-end" />
              </li>
            );
          })}
        </ul>
        <SignedCopyIssuers draft={draft} issuers={issuers} />
      </StepSlab>
      <StickyActionBar state={`Draft version ${draft.version} · step 2 of 4 · ${included} of ${ASSET_SLOTS.length} assets included`}>
        <Button variant="primary" onClick={onNext}>
          Continue to terms
        </Button>
      </StickyActionBar>
    </div>
  );
}

function TermsStep({ draft, onNext }: { draft: KitDTO; onNext: () => void }) {
  const { run, pending, error } = useAction();
  const [title, setTitle] = useState(draft.legalTitle);
  const [source, setSource] = useState(() => legalToText(draft.legalSections));
  const [pendingReview, setPendingReview] = useState(draft.legalReviewPending);
  const sections = textToLegal(source);
  const save = async () => {
    const r = await run(saveKitLegalAction, { legalTitle: title, legalSections: sections, legalReviewPending: pendingReview }, { success: "Terms saved." });
    if (r.ok) onNext();
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <StepSlab title="Terms and conditions" description="Inserted verbatim into every PDF and Word export as the legal pages. Start each section with a line beginning “## ”; separate paragraphs with a blank line.">
        <div className="space-y-4">
          <Field id="kit-legal-title" label="Section title">
            <Input id="kit-legal-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field id="kit-legal-text" label="Terms text" hint={`${sections.length} section${sections.length === 1 ? "" : "s"} detected.`}>
            <Textarea id="kit-legal-text" value={source} onChange={(e) => setSource(e.target.value)} rows={18} className="text-cell leading-[1.6]" aria-describedby="kit-legal-text-hint" />
          </Field>
          <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
            <Label htmlFor="kit-review" className="flex min-w-0 cursor-pointer flex-col items-start gap-0.5 leading-[1.4]">
              <span className="text-body font-medium text-ink">Still needs review by counsel</span>
              <span id="kit-review-hint" className="text-meta font-normal text-ink-2">
                Shown here and on the export screen as a reminder. It is never printed on client documents.
              </span>
            </Label>
            <Switch id="kit-review" checked={pendingReview} onCheckedChange={setPendingReview} aria-describedby="kit-review-hint" />
          </div>
        </div>
      </StepSlab>
      <StickyActionBar state={error ? <span className="text-bad">Couldn’t save the terms · {error.message}</span> : pending ? "Saving…" : `Draft version ${draft.version} · step 3 of 4 · ${sections.length} section${sections.length === 1 ? "" : "s"}`}>
        <Button type="submit" variant="primary" disabled={pending || sections.length === 0}>
          {pending && <Spinner data-icon="inline-start" />} Save and continue
        </Button>
      </StickyActionBar>
    </form>
  );
}

function ReviewStep({ draft, problems, previousVersion, onEdit }: { draft: KitDTO; problems: string[]; previousVersion: number | null; onEdit: (s: StepKey) => void }) {
  const { run, pending } = useAction();
  const [note, setNote] = useState("");
  const firstSetup = previousVersion === null;
  const blocked = problems.length > 0 || (!firstSetup && !note.trim());
  return (
    <div>
      <StepSlab
        title={`Review version ${draft.version}`}
        description={
          firstSetup
            ? "Publishing makes this kit active for every export and share link. A published version can never change; later edits become a new version."
            : `Publishing replaces version ${previousVersion} for new exports. Documents already exported or shared keep the version they were pinned to.`
        }
      >
        {problems.length > 0 && (
          <div role="alert" className="mb-5 border-b border-line pb-4">
            <p className="text-body font-medium text-bad">Finish these before publishing</p>
            <ul className="ledger mt-1">
              {problems.map((p) => (
                <li key={p} className="flex min-h-9 items-center gap-2 text-body text-ink">
                  <CircleAlert className="size-4 shrink-0" aria-hidden />
                  {p}
                </li>
              ))}
            </ul>
          </div>
        )}
        <KeyValueGrid
          items={[
            {
              label: "Company",
              value: (
                <>
                  {draft.companyName} <span className="text-ink-muted">({draft.legalEntityName})</span>
                </>
              ),
            },
            {
              label: "Signatory",
              value: (
                <>
                  {draft.signatoryName ? `${draft.signatoryName}, ${draft.signatoryTitle}` : "Not set"}
                  {draft.signatoryNote && (
                    <span className="mt-0.5 flex items-start gap-1.5 text-meta text-ink-2">
                      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-wait-ink" aria-hidden />
                      {draft.signatoryNote}
                    </span>
                  )}
                </>
              ),
            },
            { label: "Assets", value: ASSET_SLOTS.filter((s) => draft.assets[s]).map((s) => ASSET_SLOT_INFO[s].label).join(", ") || "None" },
            { label: "Terms", value: `${draft.legalSections.length} section${draft.legalSections.length === 1 ? "" : "s"}${draft.legalReviewPending ? " · counsel review pending" : ""}` },
          ]}
        />
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => onEdit("details")}>
            <PencilLine data-icon="inline-start" aria-hidden /> Edit details
          </Button>
          <Button variant="outline" size="sm" onClick={() => onEdit("assets")}>
            <PencilLine data-icon="inline-start" aria-hidden /> Edit assets
          </Button>
          <Button variant="outline" size="sm" onClick={() => onEdit("terms")}>
            <PencilLine data-icon="inline-start" aria-hidden /> Edit terms
          </Button>
        </div>
        {!firstSetup && (
          <div className="mt-5 border-t border-line pt-4">
            <Field id="kit-change-note" label="What changed in this version" hint="Shown in the version history, for example “New seal; liability clause updated by counsel.”">
              <Input id="kit-change-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} aria-describedby="kit-change-note-hint" />
            </Field>
          </div>
        )}
      </StepSlab>
      <StickyActionBar
        state={
          problems.length > 0
            ? `${problems.length} thing${problems.length === 1 ? "" : "s"} left before version ${draft.version} can be published`
            : !firstSetup && !note.trim()
              ? "Add a change note to publish"
              : `Publishing version ${draft.version} makes it the kit for every new export and share link`
        }
      >
        <ConfirmDialog
          title={`Discard draft version ${draft.version}?`}
          description="Nothing in this draft has been used by any export. The active kit stays as it is."
          confirmLabel="Discard draft"
          destructive
          onConfirm={async () => (await run(discardKitDraftAction, {}, { success: "Draft discarded." })).ok}
          trigger={<Button variant="ghost">Discard draft</Button>}
        />
        <ConfirmDialog
          title={`Publish brand kit version ${draft.version}?`}
          description="New exports and share links will use it. This version can never be edited afterwards."
          confirmLabel="Publish"
          onConfirm={async () => (await run(publishKitAction, { changeNote: note }, { success: `Version ${draft.version} is now active.` })).ok}
          trigger={
            <Button variant="primary" disabled={pending || blocked}>
              {pending && <Spinner data-icon="inline-start" />} Publish version {draft.version}
            </Button>
          }
        />
      </StickyActionBar>
    </div>
  );
}
