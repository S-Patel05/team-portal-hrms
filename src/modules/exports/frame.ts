/**
 * Shared, pure helpers for every export renderer (PDF template, DOCX, share page).
 * Client-safe: no DB, no pricing.
 */
import type { Block } from "@/modules/specs/model/blocks";
import { AUDIENCE_LABEL, displayHash, type ExportAudience, type ExportDocMeta } from "./model";
import { documentTimeZone, formatCalendarDate, formatDocumentDate } from "./dates";

/**
 * Sections the export frame owns. "Document control" (who/when/hash) is printed by the frame, so an authored
 * section with that title would print twice. "Commercial terms" never belongs in a document body: commercial
 * content is the pricing module's own section, rendered only for priced copies (DOC-STYLE A2/C, kit README
 * 4.5); in an SRS it must not appear even as an empty heading. Both are dropped with their children, before
 * numbering, identically in PDF, DOCX, the share page and the demo brief.
 */
const FRAME_SECTION = /^(document control|commercial terms)$/i;

export function withoutFrameSections<T extends { blocks: Block[] }>(view: T): T {
  const drop = new Set<string>();
  let dropping = false;
  for (const b of view.blocks) {
    if (b.type === "heading" && b.level === 1) dropping = FRAME_SECTION.test(b.text.trim());
    if (dropping) drop.add(b.id);
  }
  if (drop.size === 0) return view;
  return { ...view, blocks: view.blocks.filter((b) => !drop.has(b.id)) };
}

const HOW_TO_READ = /^how to read this document$/i;

/** Front matter the frame prints unnumbered on the document-control page instead of in the body. */
export interface FrontMatter {
  /** Body of an authored/generated "How to read this document" section (its heading removed), or null. */
  howToRead: Block[] | null;
}

/**
 * Take the "How to read this document" H1 section (GENERATION emits it as a body H1) out of the body BEFORE
 * numbering, so section 1 is the first real chapter and the frame can print it unnumbered on the control page
 * (PDF, DOCX and share page alike). Without such a section the frame prints its standard reading guide.
 */
export function splitFrontMatter(blocks: readonly Block[]): { front: FrontMatter; blocks: Block[] } {
  let start = -1;
  let end = blocks.length;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type !== "heading" || b.level !== 1) continue;
    if (start === -1) {
      if (HOW_TO_READ.test(b.text.trim())) start = i;
    } else {
      end = i;
      break;
    }
  }
  if (start === -1) return { front: { howToRead: null }, blocks: [...blocks] };
  return { front: { howToRead: blocks.slice(start + 1, end) }, blocks: [...blocks.slice(0, start), ...blocks.slice(end)] };
}

// ------------------------------------------------------------------ provenance source labels

/** Lookups for the opaque provenance refs GENERATION stores (`src:<sourceId>#<locator>`, `ans:<questionId>`). */
export interface SourceLookup {
  sources: ReadonlyMap<string, { title: string }>;
  answers: ReadonlyMap<string, { number: number; channel: string | null; answeredAt: string | null }>;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const SRC_REF = new RegExp(`^src:(${UUID})(?:#(.*))?$`, "i");
const ANS_REF = new RegExp(`^ans:(${UUID})$`, "i");
const RAW_ID = new RegExp(`(^|[:#])${UUID}`, "i");

/** Every source / answer id referenced by the blocks' provenance (for one batched lookup). */
export function provenanceRefIds(blocks: readonly Block[]): { sourceIds: string[]; answerIds: string[] } {
  const sourceIds = new Set<string>();
  const answerIds = new Set<string>();
  for (const b of blocks) {
    if (b.type !== "requirement" && b.type !== "user_story" && b.type !== "nfr") continue;
    const ref = b.provenance.sourceRef?.trim();
    if (!ref) continue;
    const s = SRC_REF.exec(ref);
    if (s) sourceIds.add(s[1].toLowerCase());
    const a = ANS_REF.exec(ref);
    if (a) answerIds.add(a[1].toLowerCase());
  }
  return { sourceIds: [...sourceIds], answerIds: [...answerIds] };
}

/**
 * A reader-friendly label for a provenance `sourceRef` ("Kickoff call transcript, 00:01:20", "Answer to Q-04,
 * email, 18 Nov 2026"). Human-written refs (seeded or typed: "Discovery call with owner, 2026-09-18") are
 * returned as they are. Raw ids are never printed: an unresolvable `src:`/`ans:` ref returns null.
 */
export function friendlySourceRef(ref: string, lookup: SourceLookup): string | null {
  const trimmed = ref.trim();
  if (!trimmed) return null;
  const s = SRC_REF.exec(trimmed);
  if (s) {
    const src = lookup.sources.get(s[1].toLowerCase());
    if (!src) return null;
    const locator = s[2]?.trim();
    return locator ? `${src.title}, ${locator}` : src.title;
  }
  const a = ANS_REF.exec(trimmed);
  if (a) {
    const ans = lookup.answers.get(a[1].toLowerCase());
    if (!ans) return null;
    return [`Answer to Q-${String(ans.number).padStart(2, "0")}`, ans.channel, ans.answeredAt].filter(Boolean).join(", ");
  }
  return RAW_ID.test(trimmed) ? null : trimmed;
}

// ------------------------------------------------------------------ frame text

export function isBaselinedState(state: string): boolean {
  return state === "baselined" || state === "superseded";
}

/**
 * Signature image and seal print only when all three hold (DOC-STYLE D10): the version is baselined, the copy is
 * a final client copy, and the brand-kit policy allows the person who requested it (`issuerAllowed`: the pinned
 * kit's signed-copy issuers, the Owner only by default). Otherwise the signature line stays blank.
 */
export function embedSignatureAssets(meta: Pick<ExportDocMeta, "versionState">, audience: ExportAudience, issuerAllowed: boolean): boolean {
  return issuerAllowed && isBaselinedState(meta.versionState) && (audience === "client" || audience === "client_priced");
}

/** The export checks entry recording the signature decision (and why the line was left blank). */
export function signatureCheck(meta: Pick<ExportDocMeta, "versionState">, audience: ExportAudience, issuerAllowed: boolean, hasAssets: boolean): string {
  if (!isBaselinedState(meta.versionState)) return "not embedded (not a baselined version)";
  if (audience !== "client" && audience !== "client_priced") return "not embedded (not a client copy)";
  if (!issuerAllowed) return "not embedded (the requester is not a signed-copy issuer in the brand kit)";
  return hasAssets ? "embedded (signed-copy issuer)" : "not embedded (the brand kit has no signature or seal)";
}

// ------------------------------------------------------------------ Brief vs Proposal (user decision 2026-11-24)

/**
 * Whether a client document is a requirements Brief. Both are spec documents of kind "proposal" (shared issue,
 * export, share and canary machinery); the issued blocks say which (`proposalFactsOf` → `docKind`).
 */
export function isBrief(meta: Partial<Pick<ExportDocMeta, "kind" | "proposal">>): boolean {
  return meta.kind === "proposal" && meta.proposal?.docKind === "brief";
}

/** "Brief" or "Proposal": the client document's own noun (cover facts, control rows). */
export function clientDocNoun(meta: Partial<Pick<ExportDocMeta, "kind" | "proposal">>): "Brief" | "Proposal" {
  return isBrief(meta) ? "Brief" : "Proposal";
}

// ------------------------------------------------------------------ copy type, control line, sign-off (one table)

/**
 * The copy type as printed on the cover, in document control and in the running footer of EVERY renderer (PDF,
 * DOCX). One mapping, so a priced manager copy can never say "Internal copy" on its cover while its footer says
 * "Manager copy", and a client copy with commercial terms is always told apart from the plain client copy.
 */
export function copyLabel(audience: ExportAudience): string {
  return AUDIENCE_LABEL[audience];
}

/**
 * The running-footer control line (DOC-STYLE D7):
 *  - proposal: `{docId} · {version} · Valid until {date} · {Copy type}` (the state when no validity is stated);
 *  - SRS: `{docId} · {version} · {Baselined date | Draft} · {Copy type} · {company}`.
 */
export const BLUEPRINT_FOOTER_NOTE = "Not a specification, prototype or fixed quote";

export function controlLineFor(
  meta: Pick<ExportDocMeta, "kind" | "documentNumber" | "versionLabel" | "versionState" | "baselinedAt"> & Partial<Pick<ExportDocMeta, "baselinedOn" | "timeZone" | "proposal">>,
  audience: ExportAudience,
  companyName: string,
  /** The Blueprint's printed date (session / baselined date); Blueprints only. */
  documentDate?: string,
): string {
  // Blueprint (D7): `{docId} · v{x} · {date} · Not a specification, prototype or fixed quote`.
  if (meta.kind === "blueprint") return [meta.documentNumber, meta.versionLabel, documentDate, BLUEPRINT_FOOTER_NOTE].filter(Boolean).join(" · ");
  if (meta.kind === "proposal") {
    const valid = meta.proposal?.validUntil;
    const state = isBaselinedState(meta.versionState) ? (valid ? `Valid until ${valid}` : stateLine(meta)) : stateLine(meta);
    return `${meta.documentNumber} · ${meta.versionLabel} · ${state} · ${copyLabel(audience)}`;
  }
  return `${meta.documentNumber} · ${meta.versionLabel} · ${stateLine(meta)} · ${copyLabel(audience)} · ${companyName}`;
}

/** "DOC-SRS-TABL v3 · Baseline 2" for the proposal facts strip and control table; null when unknown. */
export function basedOnLabel(meta: Pick<ExportDocMeta, "proposal">): string | null {
  const b = meta.proposal?.basedOn;
  if (!b) return null;
  return [b.documentNumber, b.versionLabel].filter(Boolean).join(" ") || b.title;
}

export const SIGNOFF_FIELDS = { signature: "Signature", name: "Name", title: "Title", date: "Date" } as const;
export const DRAFT_SIGNOFF_NOTICE = "This version is a draft and cannot be signed. Sign-off happens on a baselined version.";

export interface SignOffCopy {
  /** H1 of the block (DOC-STYLE A2 SRS "Sign-off and acknowledgement"; A3 proposal "Acceptance"). */
  heading: string;
  /** What signing means (null for an unsignable draft). */
  statement: string | null;
  /** Proposals: "Option selected" with one empty box per option name, above the two-party grid (D10). */
  optionRow: { label: string; options: string[] } | null;
}

/**
 * The sign-off block's words, by document kind, shared by the PDF and the DOCX so both say exactly the same:
 * an SRS signature confirms what will be built; a proposal signature accepts the option ticked above it.
 */
export function signOffCopy(meta: Pick<ExportDocMeta, "kind" | "versionLabel" | "versionState" | "contentHash"> & Partial<Pick<ExportDocMeta, "proposal">>): SignOffCopy {
  const signable = isBaselinedState(meta.versionState);
  const ref = `version ${meta.versionLabel}, content hash ${displayHash(meta.contentHash)}`;
  if (meta.kind === "proposal") {
    const options = meta.proposal?.options.map((o) => o.name) ?? [];
    // One version: nothing to tick. Several: one box per version name, exactly as named.
    const optionRow = signable && options.length > 1 ? { label: "Option selected", options } : null;
    if (isBrief(meta)) {
      return {
        heading: "Sign-off",
        statement: signable
          ? `Signing confirms that this brief (${ref})${optionRow ? ", for the option ticked above," : ""} describes what will be built and how each requirement is accepted, subject to the terms in Appendix A. It does not accept the delivered system; delivery acceptance happens against the acceptance criteria in this brief. Changes after signature follow the change control process.`
          : null,
        optionRow,
      };
    }
    return {
      heading: "Acceptance",
      statement: signable
        ? optionRow
          ? `Signing accepts the option ticked above, as described in this proposal (${ref}), subject to the terms in Appendix A. Changes after signature follow the change control process.`
          : `Signing accepts this proposal (${ref}), subject to the terms in Appendix A. Changes after signature follow the change control process.`
        : null,
      optionRow,
    };
  }
  return {
    heading: "Sign-off and acknowledgement",
    statement: signable
      ? `Signing confirms that this document (${ref}) describes what will be built and how it will be accepted. It does not accept the delivered system; delivery acceptance happens against the acceptance criteria in this document. Changes after signature follow the change control process.`
      : null,
    optionRow: null,
  };
}

// ------------------------------------------------------------------ appendices (proposal back matter)

const MAPPING_HEADING = /^requirements by option$/i;

export interface BackMatter {
  /** Proposals: the "Requirements by option" mapping (heading removed), printed as Appendix B. */
  mapping: Block[] | null;
}

/**
 * A proposal's "Requirements by option" mapping is Appendix B (DOC-STYLE A3): it comes after the acceptance
 * block and the terms (Appendix A), unnumbered. Take it out of the body BEFORE numbering, identically in PDF,
 * DOCX and the share page. Other kinds are returned unchanged.
 */
export function splitBackMatter(blocks: readonly Block[], kind: ExportDocMeta["kind"]): { back: BackMatter; blocks: Block[] } {
  if (kind !== "proposal") return { back: { mapping: null }, blocks: [...blocks] };
  const start = blocks.findIndex((b) => b.type === "heading" && b.level === 1 && MAPPING_HEADING.test(b.text.trim()));
  if (start === -1) return { back: { mapping: null }, blocks: [...blocks] };
  let end = blocks.length;
  for (let i = start + 1; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type === "heading" && b.level === 1) {
      end = i;
      break;
    }
  }
  return { back: { mapping: blocks.slice(start + 1, end) }, blocks: [...blocks.slice(0, start), ...blocks.slice(end)] };
}

/** Appendix titles of a proposal (A: the legal kit's terms, B: the mapping). Other kinds print the terms title as is. */
export function termsTitle(kind: ExportDocMeta["kind"], legalTitle: string): string {
  return kind === "proposal" ? `Appendix A. ${legalTitle}` : legalTitle;
}
export const MAPPING_APPENDIX_TITLE = "Appendix B. Requirements by option";

export function docTypeLabel(kind: ExportDocMeta["kind"], facts?: ExportDocMeta["proposal"]): string {
  if (kind === "proposal" && facts?.docKind === "brief") return "Requirements brief";
  return kind === "proposal" ? "Proposal" : kind === "blueprint" ? "Build Blueprint" : "Requirements specification";
}

export function runningTitle(meta: Pick<ExportDocMeta, "clientName" | "projectName" | "kind"> & Partial<Pick<ExportDocMeta, "proposal">>): string {
  const label = isBrief(meta) ? "Requirements Brief" : meta.kind === "proposal" ? "Proposal" : meta.kind === "blueprint" ? "Build Blueprint" : "Requirements Specification";
  return `${meta.clientName} · ${meta.projectName} · ${label}`;
}

/** The cover subtitle of a client document, by type. */
export function coverSubtitle(meta: Pick<ExportDocMeta, "kind" | "clientName"> & Partial<Pick<ExportDocMeta, "proposal">>): string {
  if (isBrief(meta)) return `Prepared for ${meta.clientName}: what will be built, how each requirement is accepted, and how changes are controlled after sign-off.`;
  if (meta.kind === "proposal") {
    return (meta.proposal?.options.length ?? 0) > 1
      ? `Prepared for ${meta.clientName}: the options, what each one delivers, and how we would deliver it.`
      : `Prepared for ${meta.clientName}: what we would deliver, and how we would deliver it.`;
  }
  return `Prepared for ${meta.clientName}: what the system must do, how each requirement is accepted, and how changes are controlled after sign-off.`;
}

/** Page-size kind of an export document (BUILD-CONTRACT §11: client documents follow the pinned kit, Letter by default). */
export function pageKindOf(kind: ExportDocMeta["kind"]): "spec" | "proposal" | "blueprint" {
  return kind;
}

/**
 * The baselined date as printed on documents: the stored calendar date (`baselinedOn`), else the instant converted
 * in the document's declared zone (older snapshots), never the server's zone and never the UTC date.
 */
export function baselinedDateLabel(meta: Pick<ExportDocMeta, "baselinedAt"> & Partial<Pick<ExportDocMeta, "baselinedOn" | "timeZone">>, fallbackZone?: string | null): string {
  return formatCalendarDate(meta.baselinedOn ?? null) ?? formatDocumentDate(meta.baselinedAt, documentTimeZone(meta.timeZone ?? fallbackZone));
}

export function stateLine(meta: Pick<ExportDocMeta, "versionState" | "baselinedAt"> & Partial<Pick<ExportDocMeta, "baselinedOn" | "timeZone">>): string {
  if (isBaselinedState(meta.versionState)) return `Baselined ${baselinedDateLabel(meta)}`.trim();
  if (meta.versionState === "draft") return "Draft · Not for signature";
  return "Saved version · Not for signature";
}

export function versionStateLabel(meta: Pick<ExportDocMeta, "versionState" | "baselineNo">): string {
  if (meta.versionState === "baselined") return `Baselined${meta.baselineNo ? ` (Baseline ${meta.baselineNo})` : ""}`;
  if (meta.versionState === "superseded") return `Superseded${meta.baselineNo ? ` (was Baseline ${meta.baselineNo})` : ""}`;
  if (meta.versionState === "draft") return "Working draft";
  return "Saved, not baselined";
}

// ------------------------------------------------------------------ Build Blueprint layout (ENG-10)

const GRID_CLASSES = new Set(["keep", "connect", "automate", "build"]);

/** Split Blueprint blocks into lead (headline + situation), the four graded recommendations and the rest. */
export function blueprintLayout(blocks: readonly Block[]): { lead: Block[]; grid: Block[][]; rest: Block[] } {
  const lead: Block[] = [];
  const grid: Block[][] = [];
  const rest: Block[] = [];
  let current: Block[] | null = null;
  let seenH2 = false;
  for (const b of blocks) {
    if (b.type === "heading" && b.level === 2) {
      seenH2 = true;
      if (b.classification && GRID_CLASSES.has(b.classification)) {
        current = [b];
        grid.push(current);
      } else {
        current = null;
        rest.push(b);
      }
      continue;
    }
    if (!seenH2) lead.push(b);
    else if (current) current.push(b);
    else rest.push(b);
  }
  return { lead, grid, rest };
}
