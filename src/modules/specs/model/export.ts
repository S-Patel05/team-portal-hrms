/**
 * Pure export functions over a spec document (ARCHITECTURE §5 "typed audience views").
 * CLIENT-SAFE: no DB handle, no pricing import. Exports, share links and AI context
 * builders (EXPORTS / GENERATION agents) consume these.
 *
 *  - `renderAudienceView(doc, actor)`: the audience is derived from the ACTOR's
 *    permissions (never a caller flag). Without `pricing.view`, `pricing_ref` blocks are
 *    removed entirely, so nothing downstream can even learn where prices would be.
 *  - `renderClientView(doc)`: client audience; also drops `internal` blocks.
 *  - `traceabilityMatrix(doc)`: derived requirement → section/module/story/criteria index.
 *  - `toPlainText(doc)`: deterministic text projection (AI context, search, scanners).
 */
import { asAudienceView, type AudienceView } from "@/platform/audience";
import type { Permission } from "@/platform/authz/permissions";
import {
  CLASSIFICATION_LABEL,
  PROVENANCE_LABEL,
  isRequirementLike,
  outlineOf,
  type Block,
  type Classification,
  type Priority,
  type ProvenanceKind,
  type ReqKind,
} from "./blocks";
import { blockText, blockToPlainText } from "./text";
import { CURRENCY_CODE_SOURCE, CURRENCY_SYMBOL_SOURCE, CURRENCY_WORD_SOURCE } from "@/platform/money/price-text";

export interface SpecDoc {
  documentId: string;
  title: string;
  projectName: string;
  versionLabel: string;
  state: string;
  contentHash: string | null;
  blocks: Block[];
}

/** Anything carrying effective permissions: a server Actor (Map) or a client ActorDTO (array). */
export type PermissionHolder = { permissions: ReadonlyMap<Permission, unknown> | readonly Permission[] | ReadonlySet<Permission> };

export function holds(actor: PermissionHolder, p: Permission): boolean {
  const perms = actor.permissions;
  if (Array.isArray(perms)) return perms.includes(p);
  return (perms as ReadonlyMap<Permission, unknown> | ReadonlySet<Permission>).has(p);
}

export type InternalSpecView = AudienceView<"internal", SpecDoc>;
export type ManagerSpecView = AudienceView<"manager", SpecDoc>;
export type ClientSpecView = AudienceView<"client", SpecDoc>;

export function stripPricingRefs(blocks: readonly Block[]): Block[] {
  return blocks.filter((b) => b.type !== "pricing_ref");
}

/** Audience view for a signed-in actor: pricing placeholders only survive with `pricing.view`. */
export function renderAudienceView(doc: SpecDoc, actor: PermissionHolder): ManagerSpecView | InternalSpecView {
  if (holds(actor, "pricing.view")) return asAudienceView("manager", { ...doc, blocks: [...doc.blocks] });
  return asAudienceView("internal", { ...doc, blocks: stripPricingRefs(doc.blocks) });
}

/** Client audience (share links / client exports): internal blocks and pricing removed. */
export function renderClientView(doc: SpecDoc): ClientSpecView {
  const internalIds = new Set(doc.blocks.filter((b) => b.visibility === "internal").map((b) => b.id));
  // children of an internal heading are internal too
  const blocks = doc.blocks.filter((b) => b.type !== "pricing_ref" && !internalIds.has(b.id) && !(b.parentId && internalIds.has(b.parentId)));
  return asAudienceView("client", { ...doc, blocks });
}

// ---------------------------------------------------------------- traceability

export interface TraceRow {
  blockId: string;
  reqKey: string | null;
  kind: ReqKind;
  title: string;
  sectionNumber: string;
  sectionTitle: string;
  module: string | null;
  classification: Classification | null;
  priority: Priority;
  status: "active" | "withdrawn";
  provenance: ProvenanceKind;
  provenanceLabel: string;
  sourceRef: string | null;
  acceptanceCriteria: number;
  traces: { key: string; resolved: boolean }[];
  tracedBy: string[];
}

export function traceabilityMatrix(doc: Pick<SpecDoc, "blocks">): TraceRow[] {
  const outline = outlineOf(doc.blocks);
  const headingById = new Map(outline.map((o) => [o.id, o]));
  const blocks = doc.blocks;
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const keys = new Set(blocks.filter(isRequirementLike).map((b) => b.reqKey).filter((k): k is string => Boolean(k)));

  const tracedBy = new Map<string, string[]>();
  for (const b of blocks) {
    if (!isRequirementLike(b) || !b.reqKey) continue;
    for (const t of b.traces) {
      const list = tracedBy.get(t) ?? [];
      list.push(b.reqKey);
      tracedBy.set(t, list);
    }
  }

  const moduleOf = (b: Block): { name: string | null; classification: Classification | null } => {
    let p = b.parentId ? byId.get(b.parentId) : undefined;
    let top: Block | undefined;
    while (p) {
      if (p.type === "heading" && p.role === "module") return { name: p.text, classification: p.classification };
      top = p;
      p = p.parentId ? byId.get(p.parentId) : undefined;
    }
    return top && top.type === "heading" ? { name: top.text, classification: top.classification } : { name: null, classification: null };
  };

  const rows: TraceRow[] = [];
  for (const b of blocks) {
    if (!isRequirementLike(b)) continue;
    const section = b.parentId ? headingById.get(b.parentId) : undefined;
    const mod = moduleOf(b);
    rows.push({
      blockId: b.id,
      reqKey: b.reqKey,
      kind: b.type,
      title: b.title,
      sectionNumber: section?.number ?? "",
      sectionTitle: section?.text ?? "",
      module: mod.name,
      classification: b.classification ?? mod.classification,
      priority: b.priority,
      status: b.status,
      provenance: b.provenance.kind,
      provenanceLabel: PROVENANCE_LABEL[b.provenance.kind],
      sourceRef: b.provenance.sourceRef ?? null,
      acceptanceCriteria: b.type === "user_story" ? b.acceptanceCriteria.length : 0,
      traces: b.traces.map((key) => ({ key, resolved: keys.has(key) })),
      tracedBy: b.reqKey ? (tracedBy.get(b.reqKey) ?? []) : [],
    });
  }
  return rows;
}

// ---------------------------------------------------------------- plain text

export function toPlainText(doc: Pick<SpecDoc, "title" | "blocks"> & Partial<Pick<SpecDoc, "versionLabel" | "projectName">>): string {
  const head = [`# ${doc.title}`, doc.projectName ? `Project: ${doc.projectName}` : "", doc.versionLabel ? `Version: ${doc.versionLabel}` : ""].filter(Boolean);
  const body = doc.blocks.map(blockToPlainText).filter((s) => s.trim().length > 0);
  return [...head, "", ...body].join("\n\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

// ---------------------------------------------------------------- summaries

export interface ClassificationSummary {
  classification: Classification;
  label: string;
  modules: string[];
  requirements: number;
}

/** SPEC-13: Keep / Connect / Automate / Build summary across modules and requirements. */
export function classificationSummary(blocks: readonly Block[]): { rows: ClassificationSummary[]; unclassified: number } {
  const rows = new Map<Classification, ClassificationSummary>(
    (Object.keys(CLASSIFICATION_LABEL) as Classification[]).map((c) => [c, { classification: c, label: CLASSIFICATION_LABEL[c], modules: [], requirements: 0 }]),
  );
  const matrix = traceabilityMatrix({ blocks: [...blocks] });
  let unclassified = 0;
  for (const b of blocks) {
    if (b.type === "heading" && b.classification) rows.get(b.classification)!.modules.push(b.text);
  }
  for (const r of matrix) {
    if (r.status === "withdrawn") continue;
    if (r.classification) rows.get(r.classification)!.requirements += 1;
    else unclassified += 1;
  }
  return { rows: [...rows.values()], unclassified };
}

export interface RequirementCounts {
  requirements: number;
  stories: number;
  nfrs: number;
  withdrawn: number;
  acceptanceCriteria: number;
  byProvenance: Record<ProvenanceKind, number>;
}

export function requirementCounts(blocks: readonly Block[]): RequirementCounts {
  const out: RequirementCounts = {
    requirements: 0,
    stories: 0,
    nfrs: 0,
    withdrawn: 0,
    acceptanceCriteria: 0,
    byProvenance: { client_stated: 0, inferred: 0, assumption: 0, standard_practice: 0 },
  };
  for (const b of blocks) {
    if (!isRequirementLike(b)) continue;
    if (b.status === "withdrawn") {
      out.withdrawn += 1;
      continue;
    }
    if (b.type === "requirement") out.requirements += 1;
    if (b.type === "user_story") {
      out.stories += 1;
      out.acceptanceCriteria += b.acceptanceCriteria.length;
    }
    if (b.type === "nfr") out.nfrs += 1;
    out.byProvenance[b.provenance.kind] += 1;
  }
  return out;
}

// ---------------------------------------------------------------- free-text price scanner

const PRICE_RE = new RegExp(
  `((?:${CURRENCY_SYMBOL_SOURCE})\\s?\\d|\\b(?:${CURRENCY_CODE_SOURCE})\\s?\\d|\\d[\\d,.]*\\s?(?:${CURRENCY_CODE_SOURCE}|${CURRENCY_WORD_SOURCE})\\b|\\bbudget\\b|\\bcost(s|ing)?\\b\\s+(of|is|was|will)|\\bprice[ds]?\\b\\s+(of|is|at))`,
  "i",
);

/**
 * Flags prices typed into prose (ARCHITECTURE §5 item 9). A hit is a warning shown to the
 * Manager at baseline time, never a silent rewrite.
 */
export function scanForPrices(blocks: readonly Block[]): { blockId: string; excerpt: string }[] {
  const hits: { blockId: string; excerpt: string }[] = [];
  for (const b of blocks) {
    if (b.type === "pricing_ref") continue;
    const text = blockText(b);
    const m = PRICE_RE.exec(text);
    if (m) {
      const start = Math.max(0, m.index - 40);
      hits.push({ blockId: b.id, excerpt: `${start > 0 ? "…" : ""}${text.slice(start, m.index + 60).replace(/\s+/g, " ").trim()}…` });
    }
  }
  return hits;
}
