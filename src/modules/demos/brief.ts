/**
 * Demo brief: the REDACTED (client-audience) spec view reduced to what a demo needs —
 * modules with their requirement IDs, personas, glossary and locale hints. This is the
 * only spec content that reaches the demo prompt (no pricing, no internal blocks). Pure.
 */
import { CURRENCIES, CURRENCY_CODES, isCurrency, type Currency } from "@/platform/money";
import {
  CLASSIFICATION_LABEL,
  PRIORITY_LABEL,
  isRequirementLike,
  type Block,
  type Classification,
  type Priority,
} from "@/modules/specs/model/blocks";

export interface BriefRequirement {
  key: string;
  title: string;
  type: "requirement" | "user_story" | "nfr";
  priority: "Must" | "Should" | "Could" | "Won't";
  kind: "Keep" | "Connect" | "Automate" | "Build" | null;
  story: string | null;
  statement: string | null;
}

export interface BriefModule {
  /** Heading block id (stable across versions). */
  blockId: string;
  /** Demo module id (slug). */
  id: string;
  title: string;
  classification: Classification | null;
  description: string;
  requirements: BriefRequirement[];
}

export interface DemoBrief {
  client: string;
  project: string;
  product: string;
  documentTitle: string;
  specVersion: string;
  contentHash: string;
  currency: string;
  locale: string;
  modules: BriefModule[];
  personas: string[];
  glossary: { term: string; definition: string }[];
  /** All requirement keys in the version (for the "never invent IDs" check). */
  allKeys: string[];
}

const PRIORITY_DEMO: Record<Priority, BriefRequirement["priority"]> = { must: "Must", should: "Should", could: "Could", wont: "Won't" };

export function slugId(text: string, taken: Set<string>): string {
  let base = text
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .filter((w) => !["and", "the", "of", "for", "a"].includes(w))
    .slice(0, 3)
    .join("-");
  if (!/^[a-z]/.test(base)) base = `m-${base}`;
  base = base.slice(0, 28) || "module";
  let id = base;
  let n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  taken.add(id);
  return id;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Nav titles are at most 32 characters: "Point of sale and order management" → "Point of sale". */
export function shortTitle(text: string): string {
  const t = text.trim();
  if (t.length <= 32) return t;
  const head = t.split(/\s+(?:and|&)\s+|,\s*/i)[0];
  return head.length >= 4 && head.length <= 32 ? head : clip(t, 32);
}

function textOfBlock(b: Block): string {
  if (b.type === "paragraph" || b.type === "callout") return b.content.map((c) => c.text).join("");
  return "";
}

/** Product name for the rail: the project name without the client prefix, at most 40 chars. */
export function productName(projectName: string, client: string): string {
  const stripped = projectName.replace(new RegExp(`^${client.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[:\\s-]*`, "i"), "").trim();
  return clip(stripped || projectName, 40);
}

/**
 * The currency a demo shows: the supported currency the specification mentions most (by ISO code; rupee
 * and paisa words count for PKR), else `fallback` (the organisation's base currency), else USD.
 */
export function guessDemoCurrency(text: string, fallback: string = "USD"): { currency: Currency; locale: string } {
  const counts = new Map<Currency, number>();
  for (const code of CURRENCY_CODES) {
    const n = (text.match(new RegExp(`\\b${code}\\b`, "g")) ?? []).length;
    if (n) counts.set(code, n);
  }
  const rupeeWords = (text.match(/\b(rupees?|paisa)\b/gi) ?? []).length;
  if (rupeeWords && !counts.has("INR")) counts.set("PKR", (counts.get("PKR") ?? 0) + rupeeWords);
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const currency: Currency = best ?? (isCurrency(fallback) ? fallback : "USD");
  return { currency, locale: CURRENCIES[currency].locale };
}

export function buildBrief(input: { blocks: readonly Block[]; client: string; project: string; documentTitle: string; specVersion: string; contentHash: string; defaultCurrency?: string }): DemoBrief {
  const { blocks } = input;
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const moduleHeadings = blocks.filter((b): b is Extract<Block, { type: "heading" }> => b.type === "heading" && b.role === "module");
  const taken = new Set<string>(["today", "new"]);
  const modules: BriefModule[] = moduleHeadings.map((h) => {
    const idx = blocks.indexOf(h);
    const first = blocks.slice(idx + 1).find((b) => b.type === "paragraph" || (b.type === "heading" && b.level <= h.level));
    return {
      blockId: h.id,
      id: slugId(h.text, taken),
      title: shortTitle(h.text),
      classification: h.classification,
      description: first && first.type === "paragraph" ? clip(textOfBlock(first), 160) : "",
      requirements: [],
    };
  });
  const moduleOf = (b: Block): BriefModule | undefined => {
    let p = b.parentId ? byId.get(b.parentId) : undefined;
    while (p) {
      const m = modules.find((x) => x.blockId === p!.id);
      if (m) return m;
      p = p.parentId ? byId.get(p.parentId) : undefined;
    }
    return undefined;
  };
  const allKeys: string[] = [];
  const personas = new Map<string, string>();
  const addPersona = (p: string) => {
    const v = p.trim().replace(/^(a|an|the)\s+/i, "");
    if (v && !personas.has(v.toLowerCase())) personas.set(v.toLowerCase(), v[0].toUpperCase() + v.slice(1));
  };
  // Personas come first from a "persona(s)" table when the spec has one, then from stories.
  for (const b of blocks) {
    if (b.type === "table" && /persona|stakeholder|role/i.test(b.caption) && b.rows.length > 1) {
      for (const r of b.rows.slice(b.headerRow ? 1 : 0)) if (r[0]?.trim()) addPersona(r[0]);
    }
  }
  for (const b of blocks) {
    if (!isRequirementLike(b) || !b.reqKey) continue;
    allKeys.push(b.reqKey);
    if (b.status === "withdrawn") continue;
    if (b.type === "user_story" && b.asA) addPersona(b.asA);
    const m = moduleOf(b);
    if (!m) continue;
    const kind = b.classification ?? m.classification;
    m.requirements.push({
      key: b.reqKey,
      title: clip(b.title, 90),
      type: b.type,
      priority: PRIORITY_DEMO[b.priority],
      kind: kind ? (CLASSIFICATION_LABEL[kind] as BriefRequirement["kind"]) : null,
      story: b.type === "user_story" ? clip(`As ${b.asA}, I want ${b.iWant}, so that ${b.soThat}.`, 240) : null,
      statement: b.type === "user_story" ? null : clip(b.statement, 240),
    });
  }
  const text = blocks.map(textOfBlock).join(" ");
  const money = guessDemoCurrency(`${text} ${JSON.stringify(blocks)}`, input.defaultCurrency);
  return {
    client: input.client,
    project: input.project,
    product: productName(input.project, input.client),
    documentTitle: input.documentTitle,
    specVersion: input.specVersion,
    contentHash: input.contentHash,
    currency: money.currency,
    locale: money.locale,
    modules: modules.filter((m) => m.requirements.length > 0),
    personas: [...personas.values()].slice(0, 8),
    glossary: blocks
      .filter((b): b is Extract<Block, { type: "glossary_term" }> => b.type === "glossary_term")
      .slice(0, 24)
      .map((g) => ({ term: g.term, definition: clip(g.definition, 160) })),
    allKeys,
  };
}

export interface SuggestedTier {
  key: string;
  name: string;
  moduleIds: string[];
}

/**
 * Suggested cumulative tiers when the proposal has not defined its scope sets yet: modules
 * ranked by how many Must requirements they carry; the smallest option covers the core
 * (about 40 %), the middle about 70 %, the largest everything. Editable before generating.
 */
export function suggestTiers(brief: DemoBrief): SuggestedTier[] {
  const ranked = [...brief.modules].sort((a, b) => b.requirements.filter((r) => r.priority === "Must").length - a.requirements.filter((r) => r.priority === "Must").length);
  const n = ranked.length;
  if (n === 0) return [];
  const take = (share: number) => ranked.slice(0, Math.max(1, Math.ceil(n * share))).map((m) => m.blockId);
  const tiers: SuggestedTier[] = [
    { key: "essentials", name: "Essentials", moduleIds: take(0.4) },
    { key: "operations", name: "Operations", moduleIds: take(0.7) },
    { key: "complete", name: "Complete", moduleIds: ranked.map((m) => m.blockId) },
  ];
  // Drop duplicate tiers for small specs.
  return tiers.filter((t, i) => i === 0 || t.moduleIds.length > tiers[i - 1].moduleIds.length);
}

export const PRIORITY_TEXT = PRIORITY_LABEL;
