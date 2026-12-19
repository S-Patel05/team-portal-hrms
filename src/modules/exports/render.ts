import "server-only";

/**
 * Export render job (worker). DOC-02/03/06, PROP-06.
 *
 *  1. Re-authorize: rebuild the REQUESTER's actor with current permissions and reload the
 *     document through the specs service for the artifact's audience (a revoked grant
 *     fails the job; a manager copy is never rendered for someone who lost pricing.view).
 *  2. Load the PINNED brand-kit version (bytes from private storage).
 *  3. Priced audiences only: ask the pricing provider for the commercial section.
 *  4. Render (PDF via `renderDocumentPdf`: Paged.js with the kit handlers, TOC self-check and a
 *     Chrome-native fallback, static print fonts, the page size of the pinned kit; DOCX via `docx`)
 *     from the audience view.
 *  5. Canary: for non-priced audiences, fail if any pricing value appears in the output.
 *  6. Store the bytes as an immutable private file, stamp the row (immutable from then on),
 *     notify the requester.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { and, eq, inArray, isNull, lt, or } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { loadActorForEmployee } from "@/platform/authz/load-actor";
import { logger } from "@/platform/logger";
import { notify } from "@/platform/notifications";
import { storeFile } from "@/platform/storage";
import { files } from "@/platform/storage/schema";
import { storageDriver } from "@/platform/storage/drivers";
import { brandLogoDataUrl, diagramsForBlocks, pageSizeFor, printFontFaceCss, renderDocumentPdf, type DiagramRender } from "@/modules/render/service";
import { engineSources } from "@/modules/engine/schema";
import { genQuestions } from "@/modules/generation/schema";
import { FIXED_TEXT } from "@/modules/generation/model/assemble";
import { kitSnapshot, mayIssueSignedCopies, type KitSnapshot } from "@/modules/brandkit/service";
import { scanForPrices } from "@/modules/specs/model/export";
import type { Block } from "@/modules/specs/model/blocks";
import { specImagesOfProject } from "@/modules/specs/server/images";
import { exportArtifacts, type ExportArtifactRow } from "./schema";
import { loadExportSource } from "./source";
import { loadCommercialSection, pricingNeedlesFor } from "./commercial";
import { docxTextParts, findNeedles, scanDocx } from "./canary";
import { findLegalNames, legalNameNeedles } from "@/modules/org/legal-name";
import { extractRenderedPdfText } from "./pdf-text";
import { audienceIncludesPricing, type CommercialSection } from "./model";
import { kitSummaryOf } from "./kit-summary";
import { EXPORT_ARTIFACT_KIND } from "./files";
import { buildPdfDocument, type PdfDocument } from "./pdf/template";
import { BLUEPRINT_FIT_SCALES, buildBlueprintPdfDocument } from "./pdf/blueprint-template";
import { renderDocx } from "./docx/render-docx";
import type { BrandKitSnapshot } from "./docx/types";
import { withPdfInfo } from "./pdf-metadata";
import { withoutFrameSections, embedSignatureAssets, signatureCheck, controlLineFor, baselinedDateLabel, copyLabel, docTypeLabel, friendlySourceRef, pageKindOf, splitFrontMatter, provenanceRefIds, type SourceLookup } from "./frame";
import { documentTimeZone, formatDocumentDate } from "./dates";
import { canaryCheckLabel, pricingBlockedMessage, reportPricingBlock } from "./canary-guard";

let printCss: Promise<string> | null = null;
export function loadPrintCss(): Promise<string> {
  printCss ??= readFile(path.join(process.cwd(), "src", "modules", "exports", "pdf", "print.css"), "utf8").catch((err) => {
    printCss = null;
    throw err;
  });
  return printCss;
}

async function fileBytes(fileId: string): Promise<{ bytes: Buffer; contentType: string } | null> {
  const [f] = await db.select().from(files).where(eq(files.id, fileId)).limit(1);
  if (!f || f.deletedAt) return null;
  const obj = await storageDriver().get(f.storageKey);
  const chunks: Buffer[] = [];
  for await (const c of obj.body) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
  return { bytes: Buffer.concat(chunks), contentType: f.contentType };
}

/**
 * Image blocks → bytes (PNG/JPEG only). The view decides which images exist at all; only the
 * project's own spec images are ever read (never a brand-kit seal, a payroll asset or another
 * project's file, whatever id a block carries).
 */
async function resolveImages(blocks: readonly Block[], projectId: string): Promise<Map<string, { bytes: Buffer; type: "png" | "jpg" } | null>> {
  const out = new Map<string, { bytes: Buffer; type: "png" | "jpg" } | null>();
  const owned = await specImagesOfProject(db, projectId, blocks.flatMap((b) => (b.type === "image" && b.fileId ? [b.fileId] : [])));
  for (const b of blocks) {
    if (b.type !== "image" || !b.fileId || out.has(b.fileId)) continue;
    if (!owned.has(b.fileId)) {
      out.set(b.fileId, null);
      continue;
    }
    const f = await fileBytes(b.fileId).catch(() => null);
    const type = f?.contentType === "image/png" ? "png" : f?.contentType === "image/jpeg" ? "jpg" : null;
    out.set(b.fileId, f && type ? { bytes: f.bytes, type } : null);
  }
  return out;
}

/**
 * Friendly labels for GENERATION's opaque provenance refs (`src:<sourceId>#<locator>` -> source title,
 * `ans:<questionId>` -> "Answer to Q-04, email, 18 Nov 2026"), looked up within the document's own project.
 * Raw ids are never printed (`friendlySourceRef`).
 */
async function loadSourceLookup(projectId: string, blocks: readonly Block[], timeZone: string): Promise<SourceLookup> {
  const { sourceIds, answerIds } = provenanceRefIds(blocks);
  const sources = new Map<string, { title: string }>();
  const answers = new Map<string, { number: number; channel: string | null; answeredAt: string | null }>();
  if (sourceIds.length) {
    const rows = await db
      .select({ id: engineSources.id, title: engineSources.title })
      .from(engineSources)
      .where(and(eq(engineSources.projectId, projectId), inArray(engineSources.id, sourceIds)));
    for (const r of rows) sources.set(r.id.toLowerCase(), { title: r.title });
  }
  if (answerIds.length) {
    const rows = await db
      .select({ id: genQuestions.id, number: genQuestions.number, channel: genQuestions.answerChannel, answeredAt: genQuestions.answeredAt })
      .from(genQuestions)
      .where(and(eq(genQuestions.projectId, projectId), inArray(genQuestions.id, answerIds)));
    for (const r of rows) answers.set(r.id.toLowerCase(), { number: r.number, channel: r.channel, answeredAt: r.answeredAt ? formatDocumentDate(r.answeredAt, timeZone) : null });
  }
  return { sources, answers };
}

/** Pricing values for this document, used ONLY to prove their absence in non-priced output. */
async function pricingNeedles(documentId: string, versionId: string | null): Promise<string[]> {
  return pricingNeedlesFor({ documentId, versionId });
}

/** Legal-name hits in a DOCX (every XML part, tag-stripped text), BUILD-CONTRACT §9. */
function legalNamesInDocx(bytes: Uint8Array, needles: readonly string[]): string[] {
  if (!needles.length) return [];
  const hits = new Set<string>();
  for (const part of docxTextParts(bytes)) for (const n of findLegalNames(`${part.xml}\n${part.text}`, needles)) hits.add(n);
  return [...hits];
}

interface RenderOutcome {
  bytes: Buffer;
  sha256: string;
  pages: number | null;
  contentType: string;
  extension: "pdf" | "docx";
  checks: Record<string, unknown>;
}

export class CanaryFailure extends Error {
  constructor(
    readonly hits: string[],
    readonly kind: "pricing" | "legal_name" = "pricing",
  ) {
    super(
      kind === "pricing"
        ? `Pricing canary: ${hits.length} pricing value(s) found in a copy that must not contain pricing.`
        : `Legal-name canary: ${hits.length} staff legal name(s) found in a client-facing copy.`,
    );
    this.name = "CanaryFailure";
  }
}

export interface RenderInputs {
  row: Pick<ExportArtifactRow, "format" | "audience" | "documentId" | "versionId">;
  meta: Awaited<ReturnType<typeof loadExportSource>>["meta"];
  view: Awaited<ReturnType<typeof loadExportSource>>["view"];
  kit: KitSnapshot;
  commercial: CommercialSection | null;
  generatedBy: string;
  generatedAt: Date;
  /** Values that must NOT appear for non-priced audiences. */
  needles: string[];
  /** Staff legal names (people with a work name) that must NOT appear in ANY copy (§9). */
  legalNames?: string[];
  /**
   * Drawn Mermaid diagrams by diagram block id (render service, cached by content hash). Missing entries print
   * the source panel. Omitted = draw them now (worker); tests pass a map to stay offline.
   */
  diagrams?: ReadonlyMap<string, DiagramRender>;
  /**
   * The pinned brand kit lets the requester issue signed copies (DOC-STYLE D10). Default false: the signature
   * image and seal are left out.
   */
  signedCopyAllowed?: boolean;
}

/**
 * Text carried by diagram blocks. In the DOCX the drawing is a PNG, whose labels no XML scan can read, so the
 * canaries also check the sources (and captions) the drawings were made from.
 */
function diagramText(blocks: readonly Block[]): string {
  return blocks
    .filter((b): b is Extract<Block, { type: "diagram" }> => b.type === "diagram")
    .map((b) => `${b.source}\n${b.caption}`)
    .join("\n");
}

/** A Build Blueprint that does not fit on one page even at the smallest print scale (ENG-10). */
export class BlueprintTooLongError extends Error {
  constructor(readonly pages: number) {
    super(`The Build Blueprint runs to ${pages} pages; it must fit on one. Shorten it to the 250-450 word budget on the Blueprint tab and export again.`);
    this.name = "BlueprintTooLongError";
  }
}

/** Render at the house size, then at slightly smaller print scales, until the Blueprint fits on one page. */
export async function renderBlueprintOnePage<T extends { pdf: { pages: number } }>(attempt: (scale: number) => Promise<T>): Promise<T & { scale: number }> {
  let last: (T & { scale: number }) | null = null;
  for (const scale of BLUEPRINT_FIT_SCALES) {
    const r = await attempt(scale);
    last = { ...r, scale };
    if (r.pdf.pages <= 1) return last;
  }
  throw new BlueprintTooLongError(last?.pdf.pages ?? 2);
}

/** Pure-ish render step (no DB writes): used by the job and by the canary tests. */
export async function renderExport(input: RenderInputs): Promise<RenderOutcome> {
  const { row, meta, kit } = input;
  const priced = audienceIncludesPricing(row.audience);
  const commercial = priced ? input.commercial : null;
  const view = withoutFrameSections(input.view);
  const images = await resolveImages(view.blocks, meta.projectId);
  const kitSummary = kitSummaryOf(kit);
  const signedCopyAllowed = input.signedCopyAllowed === true;
  const embed = embedSignatureAssets(meta, row.audience, signedCopyAllowed);
  const signature = signatureCheck(meta, row.audience, signedCopyAllowed, Boolean(kit.signature || kit.seal));
  const zone = documentTimeZone(meta.timeZone ?? kitSummary.timeZone);
  const diagrams = input.diagrams ?? (await diagramsForBlocks(view.blocks, { png: row.format === "docx" }));
  const extraText = diagramText(view.blocks);

  if (row.format === "pdf") {
    const [fontCss, css, logoDark, logoLightSvg, lookup] = await Promise.all([
      loadFontCss(),
      loadPrintCss(),
      brandLogoDataUrl("horizontal-dark"),
      brandLogoDataUrl("horizontal-light"),
      loadSourceLookup(meta.projectId, view.blocks, zone),
    ]);
    const logoForLightGround = kit.logoIsBrandDefault || !kit.logo ? logoLightSvg : kit.logo.dataUrl;
    let fit: Record<string, unknown> = {};
    let doc: PdfDocument;
    let pdf: Awaited<ReturnType<typeof renderDocumentPdf>>;
    if (meta.kind === "blueprint") {
      // ENG-10: one page. Try the house size, then slightly smaller type; never cut content.
      const r = await renderBlueprintOnePage(async (scale) => {
        const d = buildBlueprintPdfDocument({ meta, blocks: view.blocks, audience: row.audience, kit: kitSummary, logo: logoForLightGround, fontCss, printCss: css, generatedAt: input.generatedAt, generatedBy: input.generatedBy, disclaimerText: FIXED_TEXT.blueprintDisclaimer, scale });
        return { doc: d, pdf: await renderDocumentPdf(d.html, { engine: "auto", pageSize: d.pageSize }) };
      });
      doc = r.doc;
      pdf = r.pdf;
      fit = { onePage: true, fitScale: r.scale };
    } else {
    doc = buildPdfDocument({
      meta,
      blocks: view.blocks,
      audience: row.audience,
      kit: kitSummary,
      assets: {
        logoLight: kit.logoIsBrandDefault || !kit.logo ? logoLightSvg : kit.logo.dataUrl,
        logoDark: kit.logoIsBrandDefault || !kit.logo ? logoDark : null,
        letterhead: kit.letterhead?.dataUrl ?? null,
        signature: embed ? (kit.signature?.dataUrl ?? null) : null,
        seal: embed ? (kit.seal?.dataUrl ?? null) : null,
      },
      commercial,
      fontCss,
      printCss: css,
      images: new Map([...images].map(([id, v]) => [id, v ? `data:image/${v.type === "png" ? "png" : "jpeg"};base64,${v.bytes.toString("base64")}` : null])),
      generatedAt: input.generatedAt,
      generatedBy: input.generatedBy,
      disclaimerText: FIXED_TEXT.blueprintDisclaimer,
      sourceLabel: (ref) => friendlySourceRef(ref, lookup),
      diagramSvgs: new Map([...diagrams].filter(([, d]) => d.svg).map(([id, d]) => [id, d.svg!])),
      signedCopyAllowed,
    });
    // Throws DocumentRenderError on a TOC/page mismatch or a page that is not the kit's page size.
    pdf = await renderDocumentPdf(doc.html, { engine: "auto", pageSize: doc.pageSize });
    }
    if (pdf.fellBack) logger.warn({ documentId: row.documentId, reason: pdf.fallbackReason }, "export pdf: Paged.js failed, rendered with the Chrome engine");
    // Canary over the source HTML AND the text decoded from the PDF bytes (what a reader can extract).
    // DOC-STYLE D4: the full content hash (and what the file is) in the PDF metadata, as an incremental update.
    const info = {
      title: `${meta.documentNumber} ${meta.title}`,
      author: kitSummary.companyName,
      subject: `${docTypeLabel(meta.kind)} — ${meta.clientName} · ${copyLabel(row.audience)}`,
      keywords: `${meta.documentNumber} ${meta.versionLabel} ${meta.contentHash}`,
    };
    const bytes = withPdfInfo(pdf.bytes, info);
    const pdfText = `${extractRenderedPdfText(pdf.bytes)}\n${Object.values(info).join("\n")}`;
    const hits = priced ? [] : findNeedles(`${doc.html}\n${pdfText}\n${extraText}`, input.needles);
    if (hits.length) throw new CanaryFailure(hits);
    const legalHits = findLegalNames(`${doc.html}\n${pdfText}\n${extraText}`, input.legalNames ?? []);
    if (legalHits.length) throw new CanaryFailure(legalHits, "legal_name");
    const type3 = pdf.facts?.type3Fonts ?? null;
    if (type3) logger.warn({ documentId: row.documentId, type3 }, "export pdf: Type 3 fonts embedded (a glyph fell back to a system font)");
    // A blank page in a client document (brief or proposal) is a layout defect: logged so it is noticed, kept in checks.
    if (meta.kind === "proposal" && pdf.blankPages?.length) logger.warn({ documentId: row.documentId, blankPages: pdf.blankPages }, "export pdf: client document has blank pages");
    return {
      bytes,
      sha256: bytes === pdf.bytes ? pdf.sha256 : createHash("sha256").update(bytes).digest("hex"),
      pages: pdf.pages,
      contentType: "application/pdf",
      extension: "pdf",
      checks: {
        engine: `${pdf.engine}${pdf.fellBack ? " (fallback)" : ""} · ${pdf.chrome}`,
        pages: pdf.pages,
        pageSize: doc.pageSize === "a4" ? "A4" : "US Letter",
        tocEntries: pdf.toc.length,
        // renderDocumentPdf verified every TOC number against the PDF's named destinations (or threw).
        unresolvedTocEntries: 0,
        blankPages: pdf.blankPages ?? [],
        omittedBlocks: doc.omittedBlockIds.length,
        fonts: pdf.facts?.embeddedFonts ?? [],
        type3Fonts: type3,
        tagged: pdf.facts?.tagged ?? null,
        bookmarks: pdf.facts?.outlineCount ?? null,
        renderMs: pdf.timings.totalMs,
        pdfTextChars: pdfText.length,
        pricingCanary: canaryCheckLabel(priced),
        priceWordingWarnings: scanForPrices(view.blocks).length,
        signature,
        ...fit,
        diagrams: diagramCheck(view.blocks, diagrams),
      },
    };
  }

  const docxKit: BrandKitSnapshot = {
    version: kitSummary.version,
    companyName: kitSummary.companyName,
    website: kitSummary.website,
    email: kitSummary.email,
    phone: kitSummary.phone,
    location: kitSummary.location,
    logo: kit.logo ? { data: kit.logo.data, type: kit.logo.type } : undefined,
    signature: embed && kit.signature ? { data: kit.signature.data, type: kit.signature.type } : undefined,
    stamp: embed && kit.seal ? { data: kit.seal.data, type: kit.seal.type } : undefined,
    signatory: { name: kitSummary.signatoryName, role: kitSummary.signatoryTitle },
    legalTitle: kitSummary.legalTitle,
    legal: kitSummary.legal,
    // The counsel-review flag is admin-only; it is never printed on exports (DOC-STYLE D10).
    legalReviewPending: false,
  };
  // The Blueprint's letterhead date, as the PDF prints it (baselined date, else the export date; DOC-STYLE A1).
  const blueprintDate = meta.kind === "blueprint" ? (meta.baselinedAt ? baselinedDateLabel(meta, zone) : formatDocumentDate(input.generatedAt, zone)) : undefined;
  // Same structure as the PDF: the reading guide leaves the body before numbering (DOC-03).
  const split = splitFrontMatter(view.blocks);
  const pngBySource = pngsBySource(view.blocks, diagrams);
  const out = await renderDocx({
    view: { ...view, blocks: split.blocks },
    frontMatter: split.front,
    kind: meta.kind,
    documentNumber: meta.documentNumber,
    clientName: meta.clientName,
    preparedBy: meta.preparedBy,
    generatedAt: `${input.generatedAt.toISOString().slice(0, 16).replace("T", " ")} UTC`,
    generatedBy: input.generatedBy,
    revisions: meta.revisions.map((r) => ({ version: r.version, date: r.date, author: r.author, summary: `${r.state}: ${r.change}${r.changeRequest !== "None" ? ` (${r.changeRequest})` : ""}` })),
    reviewers: meta.reviewers,
    signatories: [
      { organisation: kitSummary.companyName, name: kitSummary.signatoryName, role: kitSummary.signatoryTitle },
      { organisation: meta.clientName, name: meta.clientSignatory?.name ?? "", role: meta.clientSignatory?.title ?? "" },
    ],
    kit: docxKit,
    commercial,
    resolveImage: async (fileId) => {
      const v = images.get(fileId);
      return v ? { data: new Uint8Array(v.bytes), type: v.type } : null;
    },
    // PNG renditions of the drawn diagrams (same cache as the PDF's SVG); null prints the source panel.
    renderDiagram: async (source) => {
      const png = pngBySource.get(source);
      return png ? { data: new Uint8Array(png), type: "png" } : null;
    },
    // Same page size as the PDF of this document (one table for both renderers, BUILD-CONTRACT §11).
    options: { pageSize: pageSizeFor(pageKindOf(meta.kind), kitSummary) },
    // Same copy label, proposal facts and footer control line as the PDF (exports/frame.ts).
    copyType: row.audience,
    proposal: meta.proposal ?? null,
    issuedOn: formatDocumentDate(input.generatedAt, zone),
    documentDate: blueprintDate,
    footerLine: controlLineFor(meta, row.audience, kitSummary.companyName, blueprintDate),
  });
  const hits = priced ? [] : [...scanDocx(out.bytes, input.needles), ...findNeedles(extraText, input.needles).map((n) => `diagram: ${n}`)];
  if (hits.length) throw new CanaryFailure(hits);
  const legalHits = [...legalNamesInDocx(out.bytes, input.legalNames ?? []), ...findLegalNames(extraText, input.legalNames ?? [])];
  if (legalHits.length) throw new CanaryFailure(legalHits, "legal_name");
  return {
    bytes: out.bytes,
    sha256: out.sha256,
    pages: out.estimatedPages,
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extension: "docx",
    checks: {
      estimatedPages: out.estimatedPages,
      tocExact: out.tocExact,
      ...(meta.kind === "blueprint" ? { onePage: out.estimatedPages === 1 } : {}),
      omittedBlocks: out.omittedBlockIds.length,
      pricingCanary: canaryCheckLabel(priced),
      priceWordingWarnings: scanForPrices(view.blocks).length,
      signature,
      diagrams: diagramCheck(view.blocks, diagrams),
    },
  };
}

/** source -> PNG rendition for the document's drawn diagram blocks (the DOCX renderer asks by source). */
function pngsBySource(blocks: readonly Block[], diagrams: ReadonlyMap<string, DiagramRender>): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  for (const b of blocks) {
    if (b.type !== "diagram") continue;
    const png = diagrams.get(b.id)?.png;
    if (png) out.set(b.source, png);
  }
  return out;
}

/** "2 of 3 drawn" for the export's checks record. */
function diagramCheck(blocks: readonly Block[], diagrams: ReadonlyMap<string, DiagramRender>): string {
  const total = blocks.filter((b) => b.type === "diagram").length;
  if (!total) return "none";
  const drawn = blocks.filter((b) => b.type === "diagram" && diagrams.has(b.id)).length;
  return drawn === total ? `${total} drawn` : `${drawn} of ${total} drawn; the rest print their Mermaid source`;
}

/** The shared static print set (BUILD-CONTRACT §11): variable fonts would be embedded as Type 3. */
function loadFontCss(): Promise<string> {
  return printFontFaceCss();
}

function safeFilename(meta: { documentNumber: string; versionLabel: string }, audience: string, ext: string): string {
  return `${meta.documentNumber} ${meta.versionLabel} ${audience}`.replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "_").slice(0, 120) + `.${ext}`;
}

/**
 * A "rendering" claim older than this is treated as abandoned (the worker died; pg-boss
 * expires the job after 300 s and retries it), so the retry may claim it again.
 */
export const RENDER_CLAIM_STALE_MS = 6 * 60_000;

/**
 * The pg-boss handler body: render one queued artifact. Idempotent and claimed ATOMICALLY
 * before Chrome starts (queued → rendering in one UPDATE ... RETURNING), so duplicate jobs
 * (at-least-once delivery, concurrency 2) never render twice or store orphan files.
 */
export async function renderArtifact(artifactId: string): Promise<void> {
  const staleBefore = new Date(Date.now() - RENDER_CLAIM_STALE_MS);
  const [row] = await db
    .update(exportArtifacts)
    .set({ status: "rendering", startedAt: new Date() })
    .where(
      and(
        eq(exportArtifacts.id, artifactId),
        isNull(exportArtifacts.finishedAt),
        or(
          eq(exportArtifacts.status, "queued"),
          and(eq(exportArtifacts.status, "rendering"), or(isNull(exportArtifacts.startedAt), lt(exportArtifacts.startedAt, staleBefore))),
        ),
      ),
    )
    .returning();
  if (!row) return; // finished, or another job holds a live claim

  const fail = async (message: string) => {
    await db.update(exportArtifacts).set({ status: "failed", error: message.slice(0, 1000), finishedAt: new Date() }).where(eq(exportArtifacts.id, artifactId));
    await notify({
      to: [row.requestedBy],
      type: "exports.failed",
      title: `Export failed: ${row.documentNumber} ${row.versionLabel}`,
      body: message.slice(0, 200),
      href: `/projects/${row.projectId}/exports`,
      entity: { type: "export_artifact", id: row.id },
    }).catch(() => undefined);
  };

  const actor = await loadActorForEmployee(row.requestedBy, { userId: null, sessionId: null });
  if (!actor) return fail("The person who requested this export no longer has access.");

  try {
    // The pinned kit first: it declares the document's time zone, in which every printed date is computed.
    const kit = await kitSnapshot(row.kitId);
    const source = await loadExportSource(actor, row.documentId, row.versionId ?? "draft", row.audience, { timeZone: kit.row.timeZone });
    if (row.versionId && source.meta.contentHash !== row.contentHash) throw new Error("The version content changed since the export was requested.");
    const priced = audienceIncludesPricing(row.audience);
    const commercial = priced ? await loadCommercialSection(actor, { documentId: row.documentId, versionId: row.versionId, audience: row.audience }) : null;
    if (row.audience === "client_priced") {
      await audit(actor, "export.pricing_included", { type: "export_artifact", id: row.id }, { format: row.format, documentId: row.documentId, hasSection: Boolean(commercial) }, { sensitive: true });
    }
    const needles = priced ? [] : await pricingNeedles(row.documentId, row.versionId);
    const legalNames = await legalNameNeedles();
    // DOC-STYLE D10: the signature and seal print only for people the pinned kit names as signed-copy issuers.
    // Decided at request time (part of the cache key) and re-checked here with the requester's current standing.
    const signedCopyAllowed = row.signed && (await mayIssueSignedCopies(kit.row, actor.employeeId));
    if (row.signed && !signedCopyAllowed) throw new Error("The person who requested this signed copy may no longer issue copies with the company signature.");
    const out = await renderExport({ row, meta: source.meta, view: source.view, kit, commercial, generatedAt: new Date(), generatedBy: actor.name, needles, legalNames, signedCopyAllowed });
    const stored = await storeFile(null, {
      ownerKind: EXPORT_ARTIFACT_KIND,
      ownerId: row.id,
      filename: safeFilename(source.meta, row.audience, out.extension),
      body: out.bytes,
      allowedTypes: [out.contentType],
      maxBytes: 80 * 1024 * 1024,
      immutable: true,
    });
    await db
      .update(exportArtifacts)
      .set({
        status: "ready",
        fileId: stored.id,
        fileSha256: out.sha256,
        sizeBytes: out.bytes.length,
        pages: out.pages,
        checks: out.checks,
        contentHash: source.meta.contentHash,
        versionLabel: source.meta.versionLabel,
        finishedAt: new Date(),
      })
      .where(eq(exportArtifacts.id, row.id));
    await audit(actor, "export.rendered", { type: "export_artifact", id: row.id }, { format: row.format, audience: row.audience, kitVersion: row.kitVersion, fileSha256: out.sha256 }, { sensitive: priced });
    await notify({
      to: [row.requestedBy],
      type: "exports.ready",
      title: `${row.format === "pdf" ? "PDF" : "Word"} export ready: ${row.documentNumber} ${source.meta.versionLabel}`,
      href: `/projects/${row.projectId}/exports`,
      entity: { type: "export_artifact", id: row.id },
    }).catch(() => undefined);
  } catch (err) {
    if (err instanceof CanaryFailure && err.kind === "legal_name") {
      logger.error({ artifactId, hits: err.hits.length }, "export blocked by legal-name canary");
      await audit(actor, "export.canary_blocked", { type: "export_artifact", id: row.id }, { documentId: row.documentId, hits: err.hits.length, kind: "legal_name" }, { outcome: "failure", sensitive: true }).catch(() => undefined);
      return fail("Blocked by the name check: a staff member's legal name appears in this copy. Client-facing documents use work names only. Edit the document text and try again.");
    }
    if (err instanceof CanaryFailure) {
      logger.error({ artifactId, hits: err.hits.length }, "export blocked by pricing canary");
      // The reason is itself pricing information ("that number IS a price"): only pricing.view holders learn it.
      await reportPricingBlock(actor, {
        channel: "export",
        documentId: row.documentId,
        projectId: row.projectId,
        documentNumber: row.documentNumber,
        versionLabel: row.versionLabel,
        entity: { type: "export_artifact", id: row.id },
        hits: err.hits.length,
      });
      return fail(pricingBlockedMessage(actor));
    }
    logger.error({ err, artifactId }, "export render failed");
    return fail(err instanceof Error ? err.message : "Rendering failed.");
  }
}
