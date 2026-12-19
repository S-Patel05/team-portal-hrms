"use client";

import { useEffect, useMemo, useState } from "react";
import { CircleAlert, Download, FileDown, FileText, FileType, ListChecks, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { AreaTile } from "@/components/shell/area-tile";
import { EmptyState } from "@/components/shell/empty-state";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { useAction } from "./use-action";
import { OutputList, OutputRow, sizeText, whenText } from "./output-row";
import { exportDownloadAction, exportStatusAction, requestExportAction, retryExportAction } from "../actions";
import { AUDIENCE_DESCRIPTION, AUDIENCE_LABEL, type ExportAudience } from "../model";
import type { ExportArtifactDTO, ExportableDocument } from "../service";

/** Status words (DIRECTION-V3 §4.4): one adjective per state, tint + icon from the shared badge. */
const STATUS: Record<ExportArtifactDTO["status"], { label: string; tone: StatusTone }> = {
  queued: { label: "Waiting", tone: "neutral" },
  rendering: { label: "In progress", tone: "info" },
  ready: { label: "Ready", tone: "ok" },
  failed: { label: "Failed", tone: "bad" },
};

/** A radio card (DIRECTION-V3 §9 "Segmented control, radio cards"): the whole card is the target. */
function ChoiceRow({ id, value, title, hint }: { id: string; value: string; title: string; hint: string }) {
  return (
    <Label
      htmlFor={id}
      className="flex min-h-14 cursor-pointer items-start gap-3 rounded-[var(--r-tile)] border border-line bg-surface px-3.5 py-3 leading-[1.4] transition-colors duration-[var(--dur-hover)] has-[[data-state=checked]]:border-action has-[[data-state=checked]]:bg-action-tint fine:hover:bg-raised"
    >
      <RadioGroupItem id={id} value={value} className="mt-[0.2rem]" />
      <span className="flex min-w-0 flex-col items-start gap-0.5">
        <span className="text-ui font-semibold text-ink">{title}</span>
        <span className="text-meta font-normal text-ink-2">{hint}</span>
      </span>
    </Label>
  );
}

export function ExportDialog({ documents, audiences, disabled }: { documents: ExportableDocument[]; audiences: ExportAudience[]; disabled?: boolean }) {
  const { run, pending, error } = useAction();
  const [open, setOpen] = useState(false);
  const [docId, setDocId] = useState(documents[0]?.id ?? "");
  const doc = documents.find((d) => d.id === docId);
  const defaultVersion = (d?: ExportableDocument) => d?.versions.find((v) => v.current)?.id ?? d?.versions[0]?.id ?? "draft";
  const [versionRef, setVersionRef] = useState(defaultVersion(doc));
  const [format, setFormat] = useState<"pdf" | "docx">("pdf");
  const [audience, setAudience] = useState<ExportAudience>("client");
  // Priced copies exist only for a brief's or proposal's client document (an SRS never carries prices), and a
  // priced CLIENT copy only when that document's setup includes pricing.
  const audiencesFor = (d?: ExportableDocument) =>
    audiences.filter((a) => (d?.kind === "proposal" ? !(a === "client_priced" && d.setup && !d.setup.includePricing) : a !== "manager" && a !== "client_priced"));
  const docAudiences = audiencesFor(doc);
  const pricedHidden = doc?.kind !== "proposal" && audiences.some((a) => a === "manager" || a === "client_priced");
  const pricingExcluded = doc?.kind === "proposal" && doc.setup?.includePricing === false && audiences.includes("client_priced");
  const version = doc?.versions.find((v) => v.id === versionRef);
  const clientAudience = audience === "client" || audience === "client_priced";
  const invalid = !doc || (versionRef === "draft" && clientAudience);
  // On phones the node is the bar's raised tile (§10); the desktop button hides below md.
  useMobileNode({ label: "Export document", icon: FileDown, disabled: disabled || documents.length === 0, onSelect: () => setOpen(true) });

  const submit = async () => {
    const r = await run(requestExportAction, { documentId: docId, versionRef, format, audience }, {
      success: (d) => (d.reused ? "Already rendered for this version: the stored file is ready to download." : "Export queued. It appears in Documents when it is ready."),
    });
    if (r.ok) setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="primary" className="hidden md:inline-flex" disabled={disabled || documents.length === 0}>
          <FileDown data-icon="inline-start" aria-hidden /> Export document
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Export a document</DialogTitle>
          <DialogDescription>PDF and Word copies come from the same version and carry your brand kit. An agreed version is made once; later downloads get the same file.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60dvh] space-y-5 overflow-y-auto pr-1">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="exp-doc">Document</Label>
              <Select
                value={docId}
                onValueChange={(v) => {
                  const next = documents.find((d) => d.id === v);
                  setDocId(v);
                  setVersionRef(defaultVersion(next));
                  if (!audiencesFor(next).includes(audience)) setAudience("client");
                }}
              >
                <SelectTrigger id="exp-doc" className="w-full">
                  <SelectValue placeholder="Choose a document" />
                </SelectTrigger>
                <SelectContent>
                  {documents.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.title}
                      {d.kind === "proposal" ? (d.setup?.docKind === "brief" ? " (brief)" : " (proposal)") : d.kind === "blueprint" ? " (Build Blueprint)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exp-version">Version</Label>
              <Select value={versionRef} onValueChange={setVersionRef}>
                <SelectTrigger id="exp-version" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {doc?.versions.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.label}
                      {v.current ? " (latest agreed)" : v.state === "superseded" ? " (replaced)" : v.baselined ? " (agreed)" : " (saved, not agreed yet)"}
                    </SelectItem>
                  ))}
                  <SelectItem value="draft">Working draft (for the team only)</SelectItem>
                </SelectContent>
              </Select>
              {version && !version.baselined && <p className="text-meta text-ink-2">Not agreed yet: the copy says so and has no signature block.</p>}
            </div>
          </div>
          <fieldset>
            <legend className="mb-2 text-label text-ink">Format</legend>
            <RadioGroup value={format} onValueChange={(v) => setFormat(v as "pdf" | "docx")} className="grid gap-2 sm:grid-cols-2">
              <ChoiceRow id="exp-format-pdf" value="pdf" title="PDF" hint="The copy to send and print: brand fonts, contents with page numbers." />
              <ChoiceRow id="exp-format-docx" value="docx" title="Word" hint="For clients who add comments in Word." />
            </RadioGroup>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-label text-ink">Who it is for</legend>
            <RadioGroup value={audience} onValueChange={(v) => setAudience(v as ExportAudience)} className="grid gap-2">
              {docAudiences.map((a) => (
                <ChoiceRow key={a} id={`exp-aud-${a}`} value={a} title={AUDIENCE_LABEL[a]} hint={AUDIENCE_DESCRIPTION[a]} />
              ))}
            </RadioGroup>
            {versionRef === "draft" && clientAudience && (
              <p role="alert" className="mt-2 flex items-center gap-1.5 text-meta text-bad-ink">
                <CircleAlert className="size-4 shrink-0" aria-hidden /> Client copies come from a saved version, never the working draft. Pick a version above.
              </p>
            )}
            {pricingExcluded && <p className="mt-2 text-meta text-ink-2">This {doc?.setup?.docKind === "brief" ? "brief" : "proposal"} is set to leave pricing out of client copies.</p>}
            {pricedHidden && <p className="mt-2 text-meta text-ink-2">Specifications never carry prices. Copies with prices come from a proposal.</p>}
          </fieldset>
          {error && !error.fieldErrors && (
            <p role="alert" className="flex items-center gap-1.5 text-meta text-bad-ink">
              <CircleAlert className="size-4 shrink-0" aria-hidden /> {error.message}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={pending || invalid}>
            {pending && <Spinner data-icon="inline-start" />} {pending ? "Starting…" : `Make the ${format === "pdf" ? "PDF" : "Word"} copy`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Render checks as ledger rows in a popover anchored to the "Checks" trigger. */
function ChecksPopover({ a }: { a: ExportArtifactDTO }) {
  const c = a.checks ?? {};
  const rows: [string, string][] = [];
  if (a.format === "pdf") {
    rows.push(["Pages", String(c.pages ?? a.pages ?? "—")]);
    rows.push(["Contents page numbers", c.unresolvedTocEntries === 0 ? `All ${String(c.tocEntries ?? "")} correct` : `${String(c.unresolvedTocEntries)} missing`]);
    rows.push(["Blank pages", Array.isArray(c.blankPages) && c.blankPages.length ? (c.blankPages as number[]).join(", ") : "None"]);
  } else {
    rows.push(["Pages (estimate)", String(c.estimatedPages ?? "—")]);
    rows.push(["Contents page numbers", c.tocExact ? "Correct" : "Word fills them in when opened"]);
  }
  rows.push(["Prices left out", String(c.pricingCanary ?? "—")]);
  if (Number(c.priceWordingWarnings) > 0) rows.push(["Wording that looks like a price", `${String(c.priceWordingWarnings)} to review`]);
  rows.push(["Brand kit", `Version ${a.kitVersion}`]);
  rows.push(["Content fingerprint", a.contentHash.slice(0, 12) + "…"]);
  if (a.fileSha256) rows.push(["File fingerprint", a.fileSha256.slice(0, 12) + "…"]);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost">
          <ListChecks data-icon="inline-start" aria-hidden /> Checks
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[22rem] max-w-[calc(100vw-2rem)]">
        <p className="text-row text-ink">What we checked</p>
        <p className="mb-2 text-meta text-ink-2">Checked automatically when the file was made.</p>
        <dl className="divide-y divide-line text-ui">
          {rows.map(([k, v]) => (
            <div key={k} className="flex min-h-9 items-center justify-between gap-4 py-1">
              <dt className="text-ink-2">{k}</dt>
              <dd className="tabular text-right text-ink">{v}</dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

/** Documents as ledger rows (§11.12): kind tag · number · version · copy · requester · generated · pages · size · state · Download. */
export function ExportsTable({ artifacts, timeZone, readOnly }: { artifacts: ExportArtifactDTO[]; timeZone: string; readOnly: boolean }) {
  const { run, router } = useAction();
  const [busy, setBusy] = useState<string | null>(null);
  const inflight = useMemo(() => artifacts.filter((a) => a.status === "queued" || a.status === "rendering").map((a) => a.id), [artifacts]);

  useEffect(() => {
    if (inflight.length === 0) return;
    const t = setInterval(async () => {
      const r = await exportStatusAction({ artifactIds: inflight });
      if (r.ok && r.data.some((s) => s.status === "ready" || s.status === "failed")) router.refresh();
    }, 2500);
    return () => clearInterval(t);
  }, [inflight, router]);

  const download = async (id: string) => {
    setBusy(id);
    const r = await run(exportDownloadAction, { artifactId: id }, { refresh: false });
    setBusy(null);
    if (r.ok) window.location.assign(r.data.url);
  };

  if (artifacts.length === 0) {
    return (
      <EmptyState
        compact
        icon={FileDown}
        hue="teal"
        title="No files yet"
        description="Make a PDF or Word copy of an agreed version. Each file is made once and kept, so every later download is the same file."
      />
    );
  }
  return (
    <OutputList label="Exported files" aria-live="polite">
      {artifacts.map((a) => {
        const live = a.status === "queued" || a.status === "rendering";
        const facts = [a.status === "ready" && a.pages ? `${a.pages} pages` : "", a.status === "ready" ? sizeText(a.sizeBytes) : ""].filter(Boolean).join(" · ");
        return (
          <OutputRow
            key={a.id}
            busy={live}
            lead={<AreaTile icon={a.format === "pdf" ? FileText : FileType} hue={a.format === "pdf" ? "teal" : "blue"} />}
            title={
              <>
                {a.audienceLabel}
                {a.includesPricing && " with pricing"} <span className="font-normal text-ink-2">· {a.format === "pdf" ? "PDF" : "Word"}</span>
              </>
            }
            sentence={
              <>
                <span className="tabular">
                  <span title={a.title}>{a.documentNumber}</span> {a.versionLabel}
                  {facts && ` · ${facts}`}
                </span>
                <span className="mt-0.5 block text-meta text-ink-3">
                  Requested by {a.requestedByName}, {whenText(a.createdAt, timeZone)}
                </span>
              </>
            }
            status={<StatusBadge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</StatusBadge>}
            actions={
              a.status === "ready" ? (
                <>
                  <Button variant="outline" onClick={() => download(a.id)} disabled={busy === a.id}>
                    {busy === a.id ? <Spinner data-icon="inline-start" /> : <Download data-icon="inline-start" aria-hidden />} {busy === a.id ? "Preparing…" : "Download"}
                  </Button>
                  <ChecksPopover a={a} />
                </>
              ) : a.status === "failed" && !readOnly ? (
                <Button variant="outline" onClick={() => run(retryExportAction, { artifactId: a.id }, { success: "Export queued again." })}>
                  <RotateCcw data-icon="inline-start" aria-hidden /> Try again
                </Button>
              ) : live ? (
                <span className="text-meta text-ink-2">{a.status === "queued" ? "Starts in a moment" : "Usually under a minute"}</span>
              ) : undefined
            }
          >
            {a.status === "failed" && a.error && (
              <p className="mt-2 flex items-start gap-2 rounded-[var(--r-tile)] bg-bad-bg px-3 py-2 text-body text-bad-ink">
                <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="min-w-0">
                  {a.error} {!readOnly && "Try again, or ask an admin if it keeps failing."}
                </span>
              </p>
            )}
          </OutputRow>
        );
      })}
    </OutputList>
  );
}
