/**
 * Branded PDF template (DOC-02): audience view → self-contained HTML for `renderDocumentPdf()`.
 *
 * Pure over its input (no DB, no pricing import, no network). Structure follows the portal
 * document house style (DOC-STYLE-KIT §D): cover → document control + revision history + how to
 * read → contents (TOC, page numbers via target-counter / the two-pass engine) → body → [commercial
 * terms, priced audiences only] → sign-off and acknowledgement → legal pages (verbatim from the
 * pinned kit).
 *
 * The BODY is the PDF kit's `renderSpecBlocks()` (spec-blocks-html.ts): real SPECS blocks with the
 * same semantics as the DOCX renderer (outline numbering after the audience filter, `{key}.AC-n`,
 * ASM/RSK/OQ-001 registers, `pricing_ref` never rendered, colgroups + `.keep` groups for paged
 * layout). This file only owns the FRAME around it.
 *
 * Every interpolation is escaped through `html`; only template markup is `raw`. Links are
 * limited to http(s)/mailto (validated by the block schema) and images are data: URLs the
 * caller resolved from private storage, so the render page never fetches anything.
 */
import { format } from "date-fns";
import { inZone } from "@/platform/time";
import { COMMERCIAL_BLOCK_ID, commercialParts, withCommercialSlot } from "../commercial-layout";
import { documentTimeZone, formatDocumentDate } from "../dates";
import { html, escapeHtml, raw, type RawHtml } from "@/modules/render/html";
import { pageSetupCss, pageSizeFor, type PageSizeName } from "@/modules/render/page-size";
import type { Block } from "@/modules/specs/model/blocks";
import { COPY_TYPE_LINE, displayHash, isClientAudience, type CommercialSection, type ExportAudience, type ExportDocMeta, type KitSummary, type AcknowledgementRecord } from "../model";
import {
  MAPPING_APPENDIX_TITLE,
  SIGNOFF_FIELDS,
  DRAFT_SIGNOFF_NOTICE,
  basedOnLabel,
  baselinedDateLabel,
  controlLineFor,
  copyLabel,
  clientDocNoun,
  coverSubtitle,
  docTypeLabel,
  embedSignatureAssets,
  isBaselinedState,
  isBrief,
  runningTitle,
  signOffCopy,
  splitBackMatter,
  splitFrontMatter,
  termsTitle,
  versionStateLabel,
  withoutFrameSections,
} from "../frame";
import { renderSpecBlocks, tocHtml, type TocEntry } from "./spec-blocks-html";

export interface PdfAssets {
  /** Logo for paper/white grounds (data URL). */
  logoLight: string;
  /** Logo for the night cover (data URL), or null to use the paper cover. */
  logoDark: string | null;
  letterhead: string | null;
  signature: string | null;
  seal: string | null;
}

export interface PdfTemplateInput {
  meta: ExportDocMeta;
  blocks: readonly Block[];
  audience: ExportAudience;
  kit: KitSummary;
  assets: PdfAssets;
  /** Only for `manager` / `client_priced` (the caller enforces this; the template also checks). */
  commercial: CommercialSection | null;
  /** @font-face rules (data: URLs). */
  fontCss: string;
  printCss: string;
  /** fileId → image data URL (PNG/JPEG) or null when unavailable. */
  images: ReadonlyMap<string, string | null>;
  generatedAt: Date;
  generatedBy: string;
  acknowledgement?: AcknowledgementRecord | null;
  /** Exact text of a fixed disclaimer (GENERATION's Blueprint disclaimer); a callout with this text prints as `.callout.disclaimer`. */
  disclaimerText?: string;
  /** Reader-friendly label for a provenance `sourceRef`; raw refs are never printed (see `friendlySourceRef`). */
  sourceLabel?: (sourceRef: string) => string | null;
  /**
   * diagram block id -> sanitized inline SVG markup (render service `renderMermaidDiagrams`). Drawn inline so the
   * labels use the embedded print fonts and stay searchable; a missing entry prints the source panel.
   */
  diagramSvgs?: ReadonlyMap<string, string>;
  /**
   * The brand-kit policy allows the requester to issue signed copies (DOC-STYLE D10). Default false: the
   * signature line stays blank and no seal prints, whatever `assets` holds.
   */
  signedCopyAllowed?: boolean;
}

export interface PdfDocument {
  html: string;
  /** Blocks deliberately not rendered (`pricing_ref`); recorded on the export row. */
  omittedBlockIds: string[];
  /** Body TOC entries (levels 1-2) plus the frame entries. */
  tocEntries: number;
  pageSize: PageSizeName;
}

// ------------------------------------------------------------------ frame

function cover(input: PdfTemplateInput, night: boolean): RawHtml {
  const { meta } = input;
  // An instant printed as a date: the calendar date in the document's declared zone (never the server's).
  const date = formatDocumentDate(input.generatedAt, docZone(input));
  const copy = copyLabel(input.audience);
  // DOC-STYLE D4: the proposal strip is Proposal / Based on / Issued / Valid until (never money); the copy type
  // prints in the cover foot, so a priced manager copy is marked on the page people glance at first.
  const facts =
    meta.kind === "proposal"
      ? [
          [clientDocNoun(meta), `${meta.documentNumber} ${meta.versionLabel}`],
          ["Based on", basedOnLabel(meta) ?? "The baselined specification"],
          ["Issued", date],
          // A Brief is not an offer: no validity; the copy type takes its place.
          isBrief(meta) ? ["Copy", copy] : ["Valid until", meta.proposal?.validUntil ?? "Not stated"],
        ]
      : [
          ["Document", meta.documentNumber],
          ["Version", meta.versionLabel],
          ["Date", date],
          ["Copy", copy],
        ];
  const logo = night ? input.assets.logoDark : input.assets.logoLight;
  return html`<section class="cover${night ? "" : " cover-light"}">
<span class="doc-title-source">${runningTitle(meta)}</span>
<span class="doc-control-source">${controlLineFor(meta, input.audience, input.kit.companyName)}</span>
<img class="logo" src="${logo ?? input.assets.logoLight}" alt="${input.kit.companyName}">
<div class="cover-body">
<span class="node" aria-hidden="true"></span>
<p class="doc-type">${docTypeLabel(meta.kind, meta.proposal)}</p>
<p class="cover-title">${meta.title}</p>
<p class="cover-sub">${coverSubtitle(meta)}</p>
<dl class="cover-facts">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
<div class="cover-foot"><span>Prepared by ${input.kit.companyName}${input.kit.location ? ` · ${input.kit.location}` : ""}</span><span>${meta.kind === "proposal" ? `${copy} · ` : ""}Confidential</span></div>
</div>
</section>`;
}

function howToRead(input: PdfTemplateInput, front: Block[] | null): RawHtml {
  const { kit } = input;
  if (front && front.length) {
    // The document's own reading guide (GENERATION emits one), unnumbered and out of the TOC.
    const own = renderSpecBlocks(front, { numbered: false, idPrefix: "f-", images: dataUrls(input.images), sourceLabel: input.sourceLabel, disclaimerText: input.disclaimerText });
    return html`<h2>How to read this document</h2>${own.body}`;
  }
  return html`<h2>How to read this document</h2>
<p>Every requirement has a permanent ID. <strong>REQ</strong> is a functional requirement, <strong>US</strong> a user story, <strong>NFR</strong> a quality requirement. IDs are never reused; withdrawn items stay listed as withdrawn.</p>
<p>Priority follows MoSCoW: Must, Should, Could, Won't (this release). Each item also shows where it sits on ${kit.companyName}'s scale: Keep, Connect, Automate or Build, from the smallest change to the largest.</p>`;
}

function dataUrls(images: ReadonlyMap<string, string | null>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [id, url] of images) if (url) out.set(id, url);
  return out;
}

/** DOC-STYLE D4 proposal control rows: what the proposal prices, and when it is valid. */
function proposalControlRows(input: PdfTemplateInput): [string, RawHtml | string][] {
  const { meta } = input;
  const based = meta.proposal?.basedOn ?? null;
  const issued = formatDocumentDate(input.generatedAt, docZone(input));
  const rows: [string, RawHtml | string][] = [
    [`${clientDocNoun(meta)} ID`, meta.documentNumber],
    [clientDocNoun(meta), meta.title],
    ["Client", `${meta.clientName} · ${meta.projectName} (${meta.projectCode})`],
    ["Version", `${meta.versionLabel} · ${versionStateLabel(meta)}`],
    ["Based on spec (ID, version)", basedOnLabel(meta) ?? "The baselined specification named in section 3"],
    ["Spec content hash", based?.contentHash ? html`<span class="hash">${based.contentHash}</span>` : "Not recorded in this version"],
    isBrief(meta) ? ["Issued", issued] : ["Issued / Valid until", `${issued} / ${meta.proposal?.validUntil ?? "not stated"}`],
    ["Content hash (SHA-256)", html`<span class="hash">${displayHash(meta.contentHash)}</span>`],
    ["Prepared by", `${meta.preparedBy.name}, ${meta.preparedBy.role}`],
  ];
  if (meta.clientSignatory) rows.push(["Client decision-maker", `${meta.clientSignatory.name}${meta.clientSignatory.title ? `, ${meta.clientSignatory.title}` : ""}`]);
  return rows;
}

function documentControl(input: PdfTemplateInput, front: Block[] | null): RawHtml {
  const { meta, kit } = input;
  const rows: [string, RawHtml | string][] =
    meta.kind === "proposal"
      ? proposalControlRows(input)
      : [
          ["Document", meta.title],
          ["Document ID", meta.documentNumber],
          ["Client / project", `${meta.clientName} · ${meta.projectName} (${meta.projectCode})`],
          ["Version / state", `${meta.versionLabel} · ${versionStateLabel(meta)}`],
          // first 16 + last 4 shown; the full hash is in the PDF metadata (DOC-STYLE D4)
          ["Content hash (SHA-256)", html`<span class="hash">${displayHash(meta.contentHash)}</span>`],
          ["Prepared by", `${meta.preparedBy.name}, ${meta.preparedBy.role}`],
        ];
  if (meta.kind !== "proposal") {
    if (meta.reviewers.length) rows.push(["Reviewed by", meta.reviewers.map((r) => `${r.name} (${r.decision})`).join("; ")]);
    if (isBaselinedState(meta.versionState) && meta.approvedByName) rows.push(["Approved for baseline by", `${meta.approvedByName}${meta.baselinedAt ? ` · ${baselinedDate(input)}` : ""}`]);
    if (meta.clientSignatory) rows.push(["Client sign-off authority", `${meta.clientSignatory.name}${meta.clientSignatory.title ? `, ${meta.clientSignatory.title}` : ""}`]);
  }
  rows.push(["Copy type", COPY_TYPE_LINE[input.audience]]);
  rows.push(["Brand and legal kit", `Kit v${kit.version} (pinned at export)`]);
  // labelled UTC, so formatted in UTC (not the renderer's local zone); matches the DOCX "Generated" stamp
  rows.push(["Exported", `${format(inZone(input.generatedAt, "UTC"), "d MMM yyyy, HH:mm")} UTC by ${input.generatedBy}`]);
  const revisions = meta.revisions.map(
    (r) => html`<tr><td class="key">${r.version}</td><td>${r.date}</td><td>${r.state}</td><td>${r.change}</td><td>${r.changeRequest}</td></tr>`,
  );
  return html`<section class="front">
${input.assets.letterhead ? html`<div class="letterhead"><img src="${input.assets.letterhead}" alt="${kit.companyName} letterhead"></div>` : ""}
<h1>Document control</h1>
<table class="control">${rows.map(([k, v]) => html`<tr><th>${k}</th><td>${v}</td></tr>`)}</table>
${revisions.length ? html`<h2>Revision history</h2><table class="data"><colgroup><col style="width:11%"><col style="width:14%"><col style="width:14%"><col style="width:41%"><col style="width:20%"></colgroup><thead><tr><th scope="col">Version</th><th scope="col">Date</th><th scope="col">State</th><th scope="col">Change</th><th scope="col">Change request</th></tr></thead><tbody>${revisions}</tbody></table>` : ""}
${howToRead(input, front)}
${!isBaselinedState(meta.versionState) ? html`<div class="callout disclaimer">This version has not been baselined. It is shared for review and cannot be signed.</div>` : ""}
</section>`;
}

function toc(body: readonly TocEntry[], frame: readonly TocEntry[]): RawHtml {
  return html`<section class="front"><h1>Contents</h1>${tocHtml(body, frame)}</section>`;
}

/** The document's declared time zone (pinned kit; older metadata falls back to the default). */
function docZone(input: Pick<PdfTemplateInput, "meta" | "kit">): string {
  return documentTimeZone(input.meta.timeZone ?? input.kit.timeZone);
}

function baselinedDate(input: Pick<PdfTemplateInput, "meta" | "kit">): string {
  return baselinedDateLabel(input.meta, input.kit.timeZone);
}

/**
 * Body of the commercial section (its numbered H1 is the body's own `COMMERCIAL_BLOCK_ID` heading, placed before
 * "Next steps"). Same parts and order as the DOCX and the share page (`commercialParts`).
 */
function commercialSection(section: CommercialSection): RawHtml {
  // Each part keeps its heading and intro with its table (never a heading stranded at a page foot); short parts
  // do not split at all.
  return html`${commercialParts(section).map(
    (part) => html`<section class="commercial-part${part.blocks.reduce((n, b) => n + (b.type === "table" ? b.rows.length : b.type === "list" ? b.items.length : 1), 0) <= 14 ? " keep" : ""}"><h2 id="commercial-${part.key}">${part.title}</h2>${part.blocks.map((b) => {
      if (b.type === "paragraph") return html`<p>${b.text}</p>`;
      if (b.type === "list") return html`<ul>${b.items.map((i) => html`<li>${i}</li>`)}</ul>`;
      const num = (c: number) => (b.numeric.includes(c) ? raw(' class="num"') : "");
      const last = b.rows.length - 1;
      return html`<table class="data commercial"><colgroup>${b.widths.map((w) => raw(`<col style="width:${w}%">`))}</colgroup><thead><tr>${b.header.map((h, c) => html`<th scope="col"${num(c)}>${h}</th>`)}</tr></thead><tbody>${b.rows.map(
        (r, i) => html`<tr${b.totalRow && i === last ? raw(' class="total"') : ""}>${r.map((cell, c) => html`<td${num(c)}>${cell}</td>`)}</tr>`,
      )}</tbody></table>`;
    })}</section>`,
  )}`;
}

function signOff(input: PdfTemplateInput): RawHtml {
  const { meta, kit } = input;
  const signable = isBaselinedState(meta.versionState);
  const embed = embedSignatureAssets(meta, input.audience, input.signedCopyAllowed === true);
  const copy = signOffCopy(meta);
  const ack = input.acknowledgement;
  const f = SIGNOFF_FIELDS;
  const party = (title: string, name: string, role: string, signature: string | null, seal: string | null) =>
    html`<div class="sig"><div class="party">${title}</div><div class="line">${signature ? html`<img class="signature" src="${signature}" alt="Signature of ${name}">` : ""}</div><div class="field">${f.signature}</div><div class="value">${name}</div><div class="field">${f.name}</div><div class="value">${role}</div><div class="field">${f.title}</div><div class="value"></div><div class="field">${f.date}</div>${seal ? html`<img class="seal" src="${seal}" alt="${kit.companyName} seal">` : ""}</div>`;
  return html`<h1 id="signoff">${copy.heading}</h1>
${
  signable
    ? html`<div class="signoff">
${copy.optionRow ? html`<p class="option-label"><strong>${copy.optionRow.label}</strong> (tick one)</p><div class="option-select" role="list">${copy.optionRow.options.map((o) => html`<span role="listitem">${o}</span>`)}</div>` : ""}
<p>${copy.statement ?? ""}</p>
<div class="sig-grid">
${party(`For ${kit.companyName}`, kit.signatoryName, kit.signatoryTitle, embed ? input.assets.signature : null, embed ? input.assets.seal : null)}
${party(`For ${meta.clientName}`, meta.clientSignatory?.name ?? "", meta.clientSignatory?.title ?? "", null, null)}
</div>
<div class="ack"><table>
<tr><th>Document</th><td>${meta.documentNumber} ${meta.versionLabel}</td></tr>
<tr><th>Content hash</th><td class="hash">${meta.contentHash}</td></tr>
<tr><th>Electronic acknowledgement</th><td>${ack ? `${ack.signerName}, ${ack.signerEmail}, ${ack.acknowledgedAt} UTC, email code verified: ${ack.emailVerified ? "yes" : "no"}` : "Not yet recorded"}</td></tr>
</table></div>
</div>`
    : html`<div class="callout disclaimer">${DRAFT_SIGNOFF_NOTICE}</div>`
}`;
}

function legal(input: PdfTemplateInput): RawHtml {
  const { kit } = input;
  return html`<section class="legal" id="legal">
<span class="legal-kit-source">Terms · Legal kit v${kit.version}</span>
<h1>${termsTitle(input.meta.kind, kit.legalTitle)}</h1>
<p class="kit-note meta">Inserted verbatim from the ${kit.companyName} legal kit v${kit.version}. Not generated.${kit.legalEntityName ? ` Contracting entity: ${kit.legalEntityName}.` : ""}</p>
${kit.legal.map((s) => html`<h2>${s.heading}</h2>${s.paragraphs.map((p) => html`<p>${p}</p>`)}`)}
</section>`;
}

/** Proposal Appendix B: the requirements-by-option mapping, after the terms, unnumbered (DOC-STYLE A3). */
function mappingAppendix(input: PdfTemplateInput, mapping: Block[] | null): RawHtml {
  if (!mapping?.length) return html``;
  const body = renderSpecBlocks(mapping, { numbered: false, idPrefix: "b-", docKind: "proposal", images: dataUrls(input.images), sourceLabel: input.sourceLabel, disclaimerText: input.disclaimerText, markInternal: !isClientAudience(input.audience) });
  return html`<section class="appendix" id="appendix-b"><h1>${MAPPING_APPENDIX_TITLE}</h1>${body.body}</section>`;
}

/** Build the complete HTML document for `renderDocumentPdf()`, plus what the render records about it. */
export function buildPdfDocument(input: PdfTemplateInput): PdfDocument {
  if (input.commercial && !(input.audience === "manager" || input.audience === "client_priced")) {
    throw new Error("A commercial section can only be rendered for the manager or client_priced audience.");
  }
  // Frame-owned sections out first, then the reading guide, THEN numbering (inside renderSpecBlocks).
  const { front, blocks: frontless } = splitFrontMatter(withoutFrameSections({ blocks: [...input.blocks] }).blocks);
  // Proposal appendices come after the acceptance block, unnumbered (A: terms, B: requirements by option).
  const { back, blocks: bodyBlocks } = splitBackMatter(frontless, input.meta.kind);
  // Priced copies only: the numbered "Commercial terms" H1 goes before "Next steps" (DOC-STYLE A3); later sections renumber.
  const blocks = withCommercialSlot(bodyBlocks, input.commercial);
  const spec = renderSpecBlocks(blocks, {
    docKind: input.meta.kind === "proposal" ? "proposal" : "srs",
    images: dataUrls(input.images),
    sourceLabel: input.sourceLabel,
    disclaimerText: input.disclaimerText,
    markInternal: !isClientAudience(input.audience),
    diagramSvgs: input.diagramSvgs,
    after: input.commercial ? new Map([[COMMERCIAL_BLOCK_ID, commercialSection(input.commercial)]]) : undefined,
  });

  const frameToc: TocEntry[] = [];
  frameToc.push({ id: "signoff", number: "", text: signOffCopy(input.meta).heading, level: 1 });
  frameToc.push({ id: "legal", number: "", text: termsTitle(input.meta.kind, input.kit.legalTitle), level: 1 });
  if (back.mapping?.length) frameToc.push({ id: "appendix-b", number: "", text: MAPPING_APPENDIX_TITLE, level: 1 });

  const pageSize = pageSizeFor(input.meta.kind === "proposal" ? "proposal" : "spec", input.kit);
  // Design v2 ("Clear by default"): every cover prints light, on white, with the light-ground logo.
  // The night cover of the v1 kit is retired; `assets.logoDark` stays in the input for older callers.
  const body = html`${cover(input, false)}${documentControl(input, front.howToRead)}${toc(spec.toc, frameToc)}${spec.body}${signOff(input)}${legal(input)}${mappingAppendix(input, back.mapping)}`;
  // Page setup (size + cover height) goes BEFORE print.css; the kit's mechanical rules after it (DOC-STYLE D2, PDF-PIPELINE §5).
  const htmlDoc = `<!doctype html><html lang="en-US"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"><title>${escapeHtml(`${input.meta.documentNumber} ${input.meta.title}`)}</title><style>${input.fontCss}</style><style>${pageSetupCss(pageSize)}</style><style>${input.printCss}</style><style>${spec.css}</style><style>.appendix{break-before:page}.appendix>h1{break-before:auto}.signoff .option-label{margin:0 0 4pt}.commercial-part>h2,.commercial-part>h2+p{break-after:avoid}.commercial-part.keep{break-inside:avoid}</style></head><body>${body.value}</body></html>`;
  return { html: htmlDoc, omittedBlockIds: spec.omittedBlockIds, tocEntries: spec.toc.length + frameToc.length, pageSize };
}

/** The HTML only (tests, previews). */
export function buildPdfHtml(input: PdfTemplateInput): string {
  return buildPdfDocument(input).html;
}
