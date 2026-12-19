/**
 * Proposal model (CLIENT-SAFE, pure). Tiers are scope sets over one pinned spec baseline
 * (ARCHITECTURE D8). Nothing in this file knows about money: the comparison table, effort,
 * timelines and the narrative are all price-free; prices are composed in ONLY by the
 * pricing module for `pricing.view` holders.
 */
import { z } from "zod";
import {
  CLASSIFICATION_LABEL,
  PRIORITY_LABEL,
  isRequirementLike,
  type Block,
  type Classification,
  type Priority,
  type ReqKind,
} from "@/modules/specs/model/blocks";
import { CURRENCY_CODE_SOURCE, CURRENCY_SYMBOL_SOURCE, CURRENCY_WORD_SOURCE } from "@/platform/money/price-text";

// ---------------------------------------------------------------- statuses

export const PROPOSAL_STATUSES = ["draft", "in_review", "ready", "sent", "accepted", "declined", "archived"] as const;
export type ProposalStatusValue = (typeof PROPOSAL_STATUSES)[number];

export const PROPOSAL_STATUS_LABEL: Record<ProposalStatusValue, string> = {
  draft: "Draft",
  in_review: "In review",
  ready: "Ready to send",
  sent: "Sent to client",
  accepted: "Accepted",
  declined: "Declined",
  archived: "Archived",
};

export const PROPOSAL_STATUS_TONE: Record<ProposalStatusValue, "neutral" | "info" | "success" | "warning" | "danger" | "muted" | "signal"> = {
  draft: "neutral",
  in_review: "info",
  ready: "signal",
  sent: "info",
  accepted: "success",
  declined: "danger",
  archived: "muted",
};

/** Statuses in which tiers, scope, estimates and narrative can still change. */
export const EDITABLE_STATUSES: readonly ProposalStatusValue[] = ["draft", "in_review"];

// ---------------------------------------------------------------- tiers

export const TIER_KEYS = ["basic", "pro", "max"] as const;
export type TierKey = (typeof TIER_KEYS)[number];
/** Absolute bounds on versions (tiers); a document's own bounds follow its versions mode (`versionBounds`). */
export const MIN_TIERS = 1;
export const MAX_TIERS = 3;

export const DELIVERY_PHASES = ["Understand", "Scope", "Build", "Test", "Introduce", "Support"] as const;

export interface TierPreset {
  key: TierKey;
  name: string;
  tagline: string;
  summary: string;
  phases: { name: string; weeks: number }[];
  deliverables: string[];
  overheadPercent: number;
}

/**
 * Starting points for new versions (tagline = the version's optional one-line subtitle). `name` is the
 * neutral fallback name; the document's naming preset (`presetNames`, `suggestOutcomeNames`) normally supplies
 * the names. The keys basic / pro / max are internal and never print. Managers rename each version freely.
 * Deliverables never reference another version by name: documents add "Includes everything in {previous
 * option}" themselves, so a rename can never leave a stale reference behind.
 */
export const TIER_PRESETS: Record<TierKey, TierPreset> = {
  basic: {
    key: "basic",
    name: "Core release",
    tagline: "The must-haves, live and supported",
    summary: "Every must-have requirement, delivered and introduced to your team. Nice-to-haves wait for a later phase.",
    phases: [
      { name: "Understand", weeks: 1 },
      { name: "Scope", weeks: 1 },
      { name: "Build", weeks: 6 },
      { name: "Test", weeks: 2 },
      { name: "Introduce", weeks: 1 },
      { name: "Support", weeks: 2 },
    ],
    deliverables: ["Working software for every must-have requirement", "Acceptance test run against the baselined criteria", "Admin and staff training session", "Two weeks of post-launch support"],
    overheadPercent: 15,
  },
  pro: {
    key: "pro",
    name: "Core + improvements",
    tagline: "Must-haves plus the improvements that pay back",
    summary: "The must-haves plus the should-have requirements that remove the most manual work.",
    phases: [
      { name: "Understand", weeks: 1 },
      { name: "Scope", weeks: 1 },
      { name: "Build", weeks: 9 },
      { name: "Test", weeks: 2 },
      { name: "Introduce", weeks: 1 },
      { name: "Support", weeks: 4 },
    ],
    deliverables: ["Should-have requirements delivered", "Data migration from the current tools", "Role-based training and a written handbook", "Four weeks of post-launch support"],
    overheadPercent: 18,
  },
  max: {
    key: "max",
    name: "Full specification",
    tagline: "The full specification, built for what comes next",
    summary: "The complete baselined specification, including could-have items, with extended hypercare.",
    phases: [
      { name: "Understand", weeks: 1 },
      { name: "Scope", weeks: 1 },
      { name: "Build", weeks: 12 },
      { name: "Test", weeks: 3 },
      { name: "Introduce", weeks: 1 },
      { name: "Support", weeks: 8 },
    ],
    deliverables: [
      "Could-have requirements delivered",
      "Monitoring and alerting set up for the live system",
      "Handover pack: architecture notes, runbooks and admin guide",
      "Eight weeks of hypercare",
    ],
    overheadPercent: 20,
  },
};

// ---------------------------------------------------------------- client document setup (user decision 2026-11-24)

/**
 * What a Manager creates from a baselined specification, and how (user decision 2026-11-24: "Brief vs Proposal,
 * versions optional, pricing optional, professional names"). Every setting is chosen in the "Create client
 * document" setup and can be changed in the document's setup until its client document is issued.
 *
 *  - Document type: a BRIEF is the detailed requirements brief for client review and sign-off (scope, modules,
 *    user stories with acceptance criteria, quality requirements, assumptions, out of scope, timeline, change
 *    control), written from the baselined specification with no sales narrative. A PROPOSAL is the commercial
 *    proposal (understanding, recommended solution, scope summary, timeline, assumptions, terms, next steps).
 *  - Versions: one scope, or 2 to 3 scope options over the same baseline (each a requirement subset with its own
 *    timeline and effort). Stored as proposal tiers; the internal keys basic / pro / max never print.
 *  - Pricing: whether client copies may carry commercial terms (from the pricing store, never from here).
 *  - Version names: professional and never forced; presets are suggestions, every name is editable.
 */
export const DOC_KINDS = ["brief", "proposal"] as const;
export type DocKind = (typeof DOC_KINDS)[number];
export const DOC_KIND_LABEL: Record<DocKind, string> = { brief: "Brief", proposal: "Proposal" };
export const DOC_KIND_DESCRIPTION: Record<DocKind, string> = {
  brief: "Detailed requirements for client review and sign-off: scope, modules, user stories with acceptance criteria, quality targets, assumptions, out of scope, timeline and change control. No sales narrative.",
  proposal: "The commercial proposal: our understanding of their needs, the recommended solution, scope summary, timeline, assumptions, terms and next steps, referencing the baselined specification.",
};

export const VERSION_MODES = ["single", "multiple"] as const;
export type VersionsMode = (typeof VERSION_MODES)[number];
export const VERSION_MODE_LABEL: Record<VersionsMode, string> = { single: "Single version", multiple: "Multiple versions" };
export const VERSION_MODE_DESCRIPTION: Record<VersionsMode, string> = {
  single: "One scope, one timeline.",
  multiple: "Two or three scope options over the same specification, each with its own timeline and effort.",
};
export type VersionCount = 1 | 2 | 3;

export const NAMING_PRESETS = ["essential", "foundation", "launch", "outcome", "basic_pro_max", "custom"] as const;
export type NamingPreset = (typeof NAMING_PRESETS)[number];
/** Fixed name sets (smallest scope first). Suggestions only: every name stays editable. */
export const PRESET_NAME_SETS: Record<"essential" | "foundation" | "launch" | "basic_pro_max", readonly [string, string, string]> = {
  essential: ["Essential", "Professional", "Enterprise"],
  foundation: ["Foundation", "Growth", "Scale"],
  launch: ["Launch", "Expand", "Transform"],
  basic_pro_max: ["Basic", "Pro", "Max"],
};
export const NAMING_PRESET_LABEL: Record<NamingPreset, string> = {
  essential: "Essential · Professional · Enterprise",
  foundation: "Foundation · Growth · Scale",
  launch: "Launch · Expand · Transform",
  outcome: "Outcome-based (AI-suggested)",
  basic_pro_max: "Basic · Pro · Max",
  custom: "Custom",
};
export const NAMING_PRESET_HINT: Record<NamingPreset, string> = {
  essential: "Classic package names that read well to most clients.",
  foundation: "Names for a platform that grows in stages.",
  launch: "Names for a change programme: go live, widen, then transform.",
  outcome: "The engine names each version by what its scope achieves, for example Connect your tools.",
  basic_pro_max: "Short tier names. Allowed, but rarely the most professional choice.",
  custom: "The names stay as they are. Type your own on the Versions tab.",
};

/**
 * The single version's own subtitle and summary (one scope, so nothing is described relative to another
 * version). Used when a document is created with, or switched to, a single version.
 */
export const SINGLE_VERSION_TEXT = {
  tagline: "",
  summary: "The scope agreed in the baselined specification, delivered, introduced to your team and supported.",
} as const;

/**
 * What a drafted text was written for: the document type, the versions mode and the internal keys of the versions.
 * Stored with each narrative version (`NarrativeSections.setup`); when it no longer matches the document's setup,
 * the text is out of date and Mark ready is blocked until it is redrafted or saved again by hand.
 */
export function setupKeyOf(docKind: DocKind, versionsMode: VersionsMode, tierKeys: readonly string[]): string {
  return `${docKind}|${versionsMode}|${[...tierKeys].sort().join(",")}`;
}

/** The default title of a document of a type ("TableTop v2 Restaurant System: requirements brief"). */
export function defaultDocumentTitle(projectName: string, docKind: DocKind): string {
  return `${projectName}: ${docKind === "brief" ? "requirements brief" : "proposal"}`;
}

export interface DocumentSetup {
  docKind: DocKind;
  versionsMode: VersionsMode;
  /** Number of versions (1 for single, 2 or 3 for multiple). */
  versionCount: VersionCount;
  /** Client copies may carry commercial terms from the pricing store. Internal reviewer copies never do. */
  includePricing: boolean;
  namingPreset: NamingPreset;
}

export const docKindSchema = z.enum(DOC_KINDS);
export const versionsModeSchema = z.enum(VERSION_MODES);
export const namingPresetSchema = z.enum(NAMING_PRESETS);

export function isDocKind(v: unknown): v is DocKind {
  return typeof v === "string" && (DOC_KINDS as readonly string[]).includes(v);
}
export function isVersionsMode(v: unknown): v is VersionsMode {
  return typeof v === "string" && (VERSION_MODES as readonly string[]).includes(v);
}
export function isNamingPreset(v: unknown): v is NamingPreset {
  return typeof v === "string" && (NAMING_PRESETS as readonly string[]).includes(v);
}

/** Defaults per document type: a Brief is one scope without prices; a Proposal has three priced versions. Both changeable. */
export function defaultSetupFor(docKind: DocKind): Omit<DocumentSetup, "namingPreset"> {
  return docKind === "brief"
    ? { docKind, versionsMode: "single", versionCount: 1, includePricing: false }
    : { docKind, versionsMode: "multiple", versionCount: 3, includePricing: true };
}

/** Allowed number of versions for a mode. */
export function versionBounds(mode: VersionsMode): { min: VersionCount; max: VersionCount } {
  return mode === "single" ? { min: 1, max: 1 } : { min: 2, max: 3 };
}

/** "Brief · Single version · No pricing", "Proposal · 3 versions · Priced": the setup as badges. */
export function setupBadges(s: Pick<DocumentSetup, "docKind" | "versionsMode" | "versionCount" | "includePricing">): string[] {
  return [DOC_KIND_LABEL[s.docKind], s.versionsMode === "single" ? "Single version" : `${s.versionCount} versions`, s.includePricing ? "Priced" : "No pricing"];
}

export function setupLabel(s: Pick<DocumentSetup, "docKind" | "versionsMode" | "versionCount" | "includePricing">): string {
  return setupBadges(s).join(" · ");
}

// ---------------------------------------------------------------- version names (client-facing)

export const OPTION_NAME_MAX_CHARS = 40;
/**
 * Longest label a demo's version switcher shows in full. Longer names (up to the 40-character limit) are shortened
 * for display only (`demoSwitcherLabel`), with the full name kept as the tooltip and accessible name. Not a limit.
 */
export const DEMO_OPTION_NAME_MAX_CHARS = 20;

/** The switcher label of a version name, as the demo skeleton draws it (`shortName` in demo-src/engine.js). */
export function demoSwitcherLabel(name: string, max = DEMO_OPTION_NAME_MAX_CHARS): string {
  const n = name.trim();
  return n.length > max ? `${n.slice(0, max - 1).trimEnd()}…` : n;
}

/**
 * Why `name` cannot be a client-facing version name, or null when it is fine. The ONLY hard checks: a name is
 * required and at most `maxChars` characters; uniqueness within the document is `duplicateNameIssue`. No word is
 * ever refused (user decision 2026-11-24): Basic, Pro, Max, Premium or anything else the manager types is allowed.
 */
export function optionNameIssue(name: string, opts: { maxChars?: number } = {}): string | null {
  const max = opts.maxChars ?? OPTION_NAME_MAX_CHARS;
  const n = name.trim();
  if (!n) return "Name the version.";
  if (n.length > max) return `Keep version names to ${max} characters or fewer.`;
  return null;
}

/** Names must be unique within a document (case and spacing ignored). Returns the problem, or null. */
export function duplicateNameIssue(names: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const raw of names) {
    const k = raw.trim().replace(/\s+/g, " ").toLowerCase();
    if (!k) continue;
    if (seen.has(k)) return `Two versions are named “${raw.trim()}”. Give each version its own name.`;
    seen.add(k);
  }
  return null;
}

const INTERNAL_CODE_PATTERNS: RegExp[] = [
  /^(?:option|tier|version|plan|package|scope|opt|v)[\s_-]*\d+$/i, // "Option 2", "tier-1", "V3"
  /^[a-z0-9]+(?:[_-][a-z0-9]+)+$/, // "core_v2", "tier-a"
  /^[A-Z]{1,3}[-_]?\d{1,3}$/, // "T1", "OPT-2"
  /^(?:basic|pro|max)$/, // the internal keys typed in lower case
];

/**
 * A soft hint (never a block) when a name reads like an internal code rather than something a client should see.
 * Returns null for normal names, including tier words such as Basic, Pro or Max written as names.
 */
export function versionNameHint(name: string): string | null {
  const n = name.trim();
  if (!n) return null;
  return INTERNAL_CODE_PATTERNS.some((re) => re.test(n)) ? "This reads like an internal code. Clients see this name, so a word such as Essential, or what the version achieves, reads better." : null;
}

/** zod schema for version-name inputs (actions): the hard checks only. */
export const optionNameSchema = z
  .string()
  .trim()
  .min(1, "Name the version.")
  .max(OPTION_NAME_MAX_CHARS, `Keep version names to ${OPTION_NAME_MAX_CHARS} characters or fewer.`);

/** Names of a fixed preset for `count` versions (null for outcome-based and custom names). */
export function presetNames(preset: NamingPreset, count: VersionCount): string[] | null {
  if (preset === "outcome" || preset === "custom") return null;
  const set = PRESET_NAME_SETS[preset];
  if (count === 1) return [set[0]];
  if (count === 2) return [set[0], set[1]];
  return [...set];
}

/**
 * The professional preset that suits a scope (deterministic, from the Keep/Connect/Automate/Build mix of the
 * baselined specification's modules): mostly new build → Launch · Expand · Transform; mostly connecting and
 * automating existing tools → Foundation · Growth · Scale; otherwise Essential · Professional · Enterprise.
 */
export function recommendedPreset(groups: readonly ScopeGroup[]): Exclude<NamingPreset, "outcome" | "custom" | "basic_pro_max"> {
  const weight: Record<Classification, number> = { keep: 0, connect: 0, automate: 0, build: 0 } as Record<Classification, number>;
  let total = 0;
  for (const g of groups) {
    for (const i of g.items) {
      const c = i.classification ?? g.classification;
      if (!c) continue;
      weight[c] = (weight[c] ?? 0) + 1;
      total += 1;
    }
  }
  if (!total) return "essential";
  if ((weight.build ?? 0) / total >= 0.5) return "launch";
  if (((weight.connect ?? 0) + (weight.automate ?? 0)) / total >= 0.5) return "foundation";
  return "essential";
}

export interface SuggestedVersionName {
  name: string;
  subtitle: string;
}

const OUTCOME_BY_CLASS: Record<Classification, string> = {
  keep: "Tidy what works",
  connect: "Connect your tools",
  automate: "Automate operations",
  build: "Build the core",
} as Record<Classification, string>;

const SUBTITLE_BY_CLASS: Record<Classification, string> = {
  keep: "Keeps what already works and tidies it up",
  connect: "Your current tools, connected so data is entered once",
  automate: "The manual steps between your tools, automated",
  build: "The core system built where nothing existing fits",
} as Record<Classification, string>;

/** True for a subtitle the engine or a preset wrote (not one a manager typed): a setup change may replace it. */
export function isEngineSubtitle(subtitle: string): boolean {
  const t = subtitle.trim();
  if (!t) return true;
  return (
    TIER_KEYS.some((k) => TIER_PRESETS[k].tagline === t) ||
    Object.values(SUBTITLE_BY_CLASS).includes(t) ||
    t === COMPLETE_SUBTITLE
  );
}

/** True for a version summary a preset wrote (not one a manager typed). */
export function isPresetSummary(summary: string): boolean {
  const t = summary.trim();
  return !t || t === SINGLE_VERSION_TEXT.summary || TIER_KEYS.some((k) => TIER_PRESETS[k].summary === t);
}

const COMPLETE_SUBTITLE = "The whole baselined specification, delivered and supported";

/**
 * Deterministic outcome-based names for versions with the given scope sets, smallest first ("Connect your tools ·
 * Automate operations · Full platform"). Used as the FakeProvider answer and as the fallback when the AI call is
 * unavailable. Each version is named by the Keep/Connect/Automate/Build step its ADDED scope mostly reaches; the
 * version that covers the whole specification is the full platform. Names are unique and at most 20 characters
 * (they also head demo tier switchers).
 */
export function suggestOutcomeNames(groups: readonly ScopeGroup[], scopes: readonly (readonly string[])[]): SuggestedVersionName[] {
  const all = scopeItems(groups);
  const classOf = new Map<string, Classification | null>();
  for (const g of groups) for (const i of g.items) classOf.set(i.blockId, i.classification ?? g.classification);
  const hasBuild = all.some((i) => classOf.get(i.blockId) === "build");
  const fallbacks = TIER_KEYS.map((k) => TIER_PRESETS[k].name);
  const used = new Set<string>();
  const out: SuggestedVersionName[] = [];
  scopes.forEach((scope, idx) => {
    const set = new Set(scope);
    const prev = idx > 0 ? new Set(scopes[idx - 1]) : new Set<string>();
    const complete = all.length > 0 && all.every((i) => set.has(i.blockId));
    let name: string;
    let subtitle: string;
    if (complete && (scopes.length === 1 || idx === scopes.length - 1)) {
      name = hasBuild ? "Full platform" : "Complete solution";
      subtitle = COMPLETE_SUBTITLE;
    } else {
      const counts = new Map<Classification, number>();
      for (const id of scope) {
        if (prev.has(id)) continue;
        const c = classOf.get(id);
        if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
      }
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      name = top ? OUTCOME_BY_CLASS[top] : fallbacks[Math.min(idx, fallbacks.length - 1)];
      subtitle = top ? SUBTITLE_BY_CLASS[top] : TIER_PRESETS[TIER_KEYS[Math.min(idx, 2)]].tagline;
    }
    let candidate = name;
    for (const f of [name, ...fallbacks, `${name} plus`]) {
      candidate = f;
      if (!used.has(candidate.toLowerCase())) break;
    }
    used.add(candidate.toLowerCase());
    out.push({ name: candidate.slice(0, DEMO_OPTION_NAME_MAX_CHARS), subtitle });
  });
  return out;
}

/**
 * Keys for N versions. One version takes the full specification ("max" scope by priority); two are must-haves,
 * then must + should; three add the full specification. Keys are internal and never print.
 */
export function tierKeysFor(count: VersionCount): TierKey[] {
  return count === 1 ? ["max"] : count === 2 ? ["basic", "pro"] : ["basic", "pro", "max"];
}

export function nextTierKey(existing: readonly string[]): TierKey | null {
  return TIER_KEYS.find((k) => !existing.includes(k)) ?? null;
}

export const PRIORITIES_FOR_TIER: Record<TierKey, Priority[]> = {
  basic: ["must"],
  pro: ["must", "should"],
  max: ["must", "should", "could"],
};

export const pricingRefForTier = (tierId: string) => `pricing:tier:${tierId}`;

// ---------------------------------------------------------------- scope

export interface ScopeItem {
  blockId: string;
  reqKey: string | null;
  kind: ReqKind;
  title: string;
  priority: Priority;
  classification: Classification | null;
}

export interface ScopeGroup {
  /** Heading block id of the group (module or top-level section), or "ungrouped". */
  id: string;
  title: string;
  isModule: boolean;
  classification: Classification | null;
  items: ScopeItem[];
}

/**
 * Scopeable items of a spec: active requirement-like blocks grouped under the module heading
 * (role "module") they sit in, or else under their top-level section. Withdrawn items and
 * "won't" priorities are excluded (they are not deliverable in this release).
 */
export function scopeGroups(blocks: readonly Block[]): ScopeGroup[] {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const groups = new Map<string, ScopeGroup>();
  const order: string[] = [];
  const groupFor = (b: Block): ScopeGroup => {
    let p = b.parentId ? byId.get(b.parentId) : undefined;
    let top: Block | undefined;
    while (p) {
      if (p.type === "heading" && p.role === "module") return ensure(p.id, p.text, true, p.classification);
      top = p;
      p = p.parentId ? byId.get(p.parentId) : undefined;
    }
    if (top && top.type === "heading") return ensure(top.id, top.text, false, top.classification);
    return ensure("ungrouped", "Other requirements", false, null);
  };
  function ensure(id: string, title: string, isModule: boolean, classification: Classification | null): ScopeGroup {
    let g = groups.get(id);
    if (!g) {
      g = { id, title, isModule, classification, items: [] };
      groups.set(id, g);
      order.push(id);
    }
    return g;
  }
  for (const b of blocks) {
    if (!isRequirementLike(b) || b.status === "withdrawn" || b.priority === "wont") continue;
    groupFor(b).items.push({
      blockId: b.id,
      reqKey: b.reqKey,
      kind: b.type,
      title: b.title,
      priority: b.priority,
      classification: b.classification,
    });
  }
  return order.map((id) => groups.get(id)!);
}

export function scopeItems(groups: readonly ScopeGroup[]): ScopeItem[] {
  return groups.flatMap((g) => g.items);
}

/** Default scope for a preset tier: by requirement priority. */
export function defaultScopeFor(key: TierKey, items: readonly ScopeItem[]): string[] {
  const allowed = PRIORITIES_FOR_TIER[key];
  return items.filter((i) => allowed.includes(i.priority)).map((i) => i.blockId);
}

/** Keep only ids that still exist in the (possibly re-pinned) baseline. */
export function reconcileScope(scope: readonly string[], items: readonly ScopeItem[]): { kept: string[]; dropped: string[] } {
  const valid = new Set(items.map((i) => i.blockId));
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const id of scope) (valid.has(id) ? kept : dropped).push(id);
  return { kept, dropped };
}

export type Coverage = "full" | "partial" | "none";

export function groupCoverage(group: ScopeGroup, scope: ReadonlySet<string>): { coverage: Coverage; included: number; total: number } {
  const included = group.items.filter((i) => scope.has(i.blockId)).length;
  const total = group.items.length;
  return { coverage: included === 0 ? "none" : included === total ? "full" : "partial", included, total };
}

// ---------------------------------------------------------------- effort and timeline

/** Tenths of a person-day → display ("12.5"). */
export function formatDays(tenths: number): string {
  const v = tenths / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export function personDays(tenths: number): string {
  const d = formatDays(tenths);
  return `${d} person-day${tenths === 10 ? "" : "s"}`;
}

/** Parse "12.5" → 125 tenths (≥ 0, ≤ 10,000 days). */
export function parseDaysToTenths(input: string | number): number | null {
  const n = typeof input === "number" ? input : Number(String(input).trim());
  if (!Number.isFinite(n) || n < 0 || n > 10_000) return null;
  return Math.round(n * 10);
}

export interface TierEffort {
  /** Sum of in-scope requirement estimates. */
  requirementsTenths: number;
  overheadTenths: number;
  totalTenths: number;
  estimated: number;
  unestimated: number;
}

export function tierEffort(scope: readonly string[], estimates: ReadonlyMap<string, number>, overheadTenths: number): TierEffort {
  let requirementsTenths = 0;
  let estimated = 0;
  let unestimated = 0;
  for (const id of scope) {
    const e = estimates.get(id);
    if (e === undefined) unestimated += 1;
    else {
      estimated += 1;
      requirementsTenths += e;
    }
  }
  return { requirementsTenths, overheadTenths, totalTenths: requirementsTenths + overheadTenths, estimated, unestimated };
}

/** Overhead suggestion: a percentage of the requirement estimates, rounded to half days. */
export function suggestedOverhead(requirementsTenths: number, percent: number): number {
  return Math.round((requirementsTenths * percent) / 100 / 5) * 5;
}

export function timelineWeeks(phases: readonly { weeks: number }[]): number {
  return phases.reduce((s, p) => s + p.weeks, 0);
}

export const phaseSchema = z.object({
  name: z.string().trim().min(1, "Name the phase").max(60),
  weeks: z.number().int().min(0).max(104),
});

// ---------------------------------------------------------------- comparison table (price-free)

export interface ComparisonTier {
  id: string;
  key: string;
  name: string;
  scopeBlockIds: readonly string[];
  weeks: number;
  effortTenths: number;
  deliverables: readonly string[];
}

export interface ComparisonRow {
  groupId: string;
  title: string;
  classification: Classification | null;
  cells: { tierId: string; coverage: Coverage; included: number; total: number }[];
}

export function comparisonRows(groups: readonly ScopeGroup[], tiers: readonly ComparisonTier[]): ComparisonRow[] {
  const sets = tiers.map((t) => ({ id: t.id, set: new Set(t.scopeBlockIds) }));
  return groups.map((g) => ({
    groupId: g.id,
    title: g.title,
    classification: g.classification,
    cells: sets.map(({ id, set }) => ({ tierId: id, ...groupCoverage(g, set) })),
  }));
}

/** Plain-text comparison table (used in AI context and the reviewer copy). Never has prices. */
export function comparisonText(groups: readonly ScopeGroup[], tiers: readonly ComparisonTier[]): string {
  const rows = comparisonRows(groups, tiers);
  const mark = (c: { coverage: Coverage; included: number; total: number }) => (c.coverage === "full" ? "Included" : c.coverage === "partial" ? `Partial (${c.included}/${c.total})` : "Not included");
  const head = `| Area | ${tiers.map((t) => t.name).join(" | ")} |`;
  const lines = rows.map((r) => `| ${r.title}${r.classification ? ` (${CLASSIFICATION_LABEL[r.classification]})` : ""} | ${r.cells.map(mark).join(" | ")} |`);
  const timeline = `| Timeline | ${tiers.map((t) => `${t.weeks} weeks`).join(" | ")} |`;
  const effort = `| Effort | ${tiers.map((t) => personDays(t.effortTenths)).join(" | ")} |`;
  return [head, `|${" --- |".repeat(tiers.length + 1)}`, ...lines, timeline, effort].join("\n");
}

// ---------------------------------------------------------------- narrative

export const NARRATIVE_LIMITS = { summary: 6000, understanding: 8000, solution: 8000, timeline: 4000, assumption: 600, assumptions: 30, terms: 12000 } as const;

export const narrativeSchema = z.object({
  summary: z.string().max(NARRATIVE_LIMITS.summary),
  understanding: z.string().max(NARRATIVE_LIMITS.understanding),
  solutions: z.record(z.string().max(20), z.string().max(NARRATIVE_LIMITS.solution)),
  timeline: z.string().max(NARRATIVE_LIMITS.timeline),
  assumptions: z.array(z.string().trim().min(1).max(NARRATIVE_LIMITS.assumption)).max(NARRATIVE_LIMITS.assumptions),
  terms: z.string().max(NARRATIVE_LIMITS.terms),
});
export type Narrative = z.infer<typeof narrativeSchema>;

export const NARRATIVE_SECTIONS = [
  { key: "summary", label: "Summary" },
  { key: "understanding", label: "Understanding of your needs" },
  { key: "solutions", label: "Proposed solution by option" },
  { key: "comparison", label: "Options at a glance" },
  { key: "timeline", label: "Timeline" },
  { key: "assumptions", label: "Assumptions" },
  { key: "terms", label: "Acceptance and change control" },
] as const;

/** Editor labels of the narrative sections, by document type and versions mode (the stored shape is the same). */
export function narrativeLabels(docKind: DocKind, versionsMode: VersionsMode): { summary: string; understanding: string; solutions: string; timeline: string; assumptions: string; terms: string } {
  if (docKind === "brief") {
    return {
      summary: "Purpose of this brief",
      understanding: "Background",
      solutions: versionsMode === "single" ? "Scope summary" : "What each option covers",
      timeline: "Timeline",
      assumptions: "Assumptions",
      terms: "Change control and acceptance",
    };
  }
  return {
    summary: "Summary",
    understanding: "Understanding of your needs",
    solutions: versionsMode === "single" ? "Recommended solution" : "Proposed solution by option",
    timeline: "Timeline",
    assumptions: "Assumptions",
    terms: "Acceptance and change control",
  };
}

/**
 * Human-authored project terms (seed draft), printed in the client document as "Acceptance
 * and change control". The engine NEVER writes terms or prices; a manager edits this text per
 * proposal. It carries no commercial wording (fees, payment, "at no extra charge", validity):
 * payment schedules live only in the pricing module's commercial section, validity is stated
 * once under Next steps, and the full terms and conditions come verbatim from the legal kit.
 * Review with counsel before client use.
 */
export const DEFAULT_TERMS = [
  "Scope. The work is limited to the option you select, as defined by the baselined specification referenced in this proposal. Anything not listed there is out of scope until agreed in writing.",
  "Change control. Changes after acceptance are raised as change requests. Each one records what changes, why, and its effect on scope and timeline, and is only carried out once you approve it in writing.",
  "Acceptance. Each deliverable is accepted against the acceptance criteria in the specification. You have ten business days to accept or list specific defects; defects against the criteria are fixed as part of the delivery.",
  "Ownership. Ownership of the custom code and documents produced for this engagement passes to you as set out in the agreement. Third-party tools and services stay under their own licences and subscriptions, which remain in your name.",
  "Confidentiality. Each party keeps the other's non-public information confidential and uses it only for this engagement.",
  "Support. Post-launch support covers defects against the acceptance criteria for the period stated in the selected option. Ongoing support and monitoring after that period are agreed separately.",
  "Outcomes. No outcome or financial result is guaranteed; deliverables and acceptance criteria are as agreed in writing.",
].join("\n\n");

/** DEFAULT_TERMS for a single-version proposal: one scope, so nothing refers to a selected option. */
export const SINGLE_DEFAULT_TERMS = DEFAULT_TERMS.replace(
  "The work is limited to the option you select, as defined by the baselined specification referenced in this proposal.",
  "The work is limited to the scope described in this proposal, as defined by the baselined specification it references.",
).replace("for the period stated in the selected option.", "for the support period stated in this proposal.");

/**
 * Human-authored change-control text of a Brief (seed draft), printed as "Change control and acceptance". Like
 * DEFAULT_TERMS it carries no commercial wording. Review with counsel before client use.
 */
export const BRIEF_DEFAULT_TERMS = [
  "Scope. This brief describes what will be built, as defined by the baselined specification it references. Anything not listed in it is out of scope until agreed in writing.",
  "Acceptance. Each requirement is accepted against its acceptance criteria and quality targets in this brief. You have ten business days to accept a delivery or list specific defects; defects against the criteria are fixed as part of the delivery.",
  "Change control. Changes after sign-off are raised as change requests. Each one records what changes, why, and its effect on scope and timeline, and is only carried out once you approve it in writing.",
  "Open items. Assumptions in this brief are confirmed with you during Understand, before Build starts; an assumption that turns out wrong is handled as a change request.",
].join("\n\n");

export function defaultTermsFor(docKind: DocKind, versionsMode: VersionsMode = "multiple"): string {
  return docKind === "brief" ? BRIEF_DEFAULT_TERMS : versionsMode === "single" ? SINGLE_DEFAULT_TERMS : DEFAULT_TERMS;
}

/** True when `terms` is one of the house drafts (not text a manager wrote): it may be replaced on a setup change. */
export function isDefaultTerms(terms: string): boolean {
  const t = terms.trim();
  return t === DEFAULT_TERMS || t === SINGLE_DEFAULT_TERMS || t === BRIEF_DEFAULT_TERMS;
}

export function emptyNarrative(tierKeys: readonly string[], docKind: DocKind = "proposal", versionsMode: VersionsMode = tierKeys.length > 1 ? "multiple" : "single"): Narrative {
  return {
    summary: "",
    understanding: "",
    solutions: Object.fromEntries(tierKeys.map((k) => [k, ""])),
    timeline: "",
    assumptions: [],
    terms: defaultTermsFor(docKind, versionsMode),
  };
}

/** Flat JSON schema for the AI draft (no recursion; terms and prices are never generated). */
export const NARRATIVE_DRAFT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "understanding", "solutions", "timeline", "assumptions"],
  properties: {
    summary: { type: "string", description: "Executive summary for the client: 2 short paragraphs, plain and claim-light." },
    understanding: { type: "string", description: "Our understanding of the client's needs, grounded only in the specification." },
    solutions: {
      type: "array",
      description: "One entry per option, describing the proposed solution in that option.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["tierKey", "text"],
        properties: {
          tierKey: { type: "string", description: "The option key exactly as given (option-1, option-2 or option-3)." },
          text: { type: "string", description: "What this option delivers and leaves out, in 1–3 short paragraphs. Refer to options only by their names." },
        },
      },
    },
    timeline: { type: "string", description: "A short paragraph describing how delivery runs through the stages for each option." },
    assumptions: { type: "array", items: { type: "string" }, description: "Assumptions the proposal relies on (max 12), each one sentence." },
  },
} as const;

// ---------------------------------------------------------------- free-text price scanner

const PRICE_PATTERNS: RegExp[] = [
  new RegExp(`(?:${CURRENCY_SYMBOL_SOURCE})\\s?\\d`, "i"),
  new RegExp(`\\b(?:${CURRENCY_CODE_SOURCE})\\s?\\d`, "i"),
  new RegExp(`\\d[\\d,.]*\\s?(?:${CURRENCY_CODE_SOURCE}|${CURRENCY_WORD_SOURCE})\\b`, "i"),
  /\b\d[\d,.]*\s?k\b(?=[^.]{0,20}\b(?:budget|price|fee|cost))/i,
  /\b(?:price[ds]?|costs?|fees?|rates?|budget)\b\s*(?:of|is|are|at|was|will be|:)\s*\S{0,4}\d/i,
  /\bper\s+(?:hour|day|month)\b[^.]{0,20}\d|\d[^.]{0,20}\bper\s+(?:hour|day)\b/i,
];

export function findPriceText(text: string): string | null {
  for (const re of PRICE_PATTERNS) {
    const m = re.exec(text);
    if (m) {
      const start = Math.max(0, m.index - 40);
      const excerpt = text.slice(start, m.index + 60).replace(/\s+/g, " ").trim();
      return `${start > 0 ? "…" : ""}${excerpt}…`;
    }
  }
  return null;
}

/**
 * Flags prices typed or generated into narrative prose (ARCHITECTURE §5 item 9). Terms are
 * scanned too: payment terms must reference the payment schedule, not state amounts.
 */
export function scanNarrativeForPrices(n: Narrative, tierNames: Record<string, string> = {}): { section: string; excerpt: string }[] {
  const out: { section: string; excerpt: string }[] = [];
  const check = (section: string, text: string) => {
    const hit = findPriceText(text);
    if (hit) out.push({ section, excerpt: hit });
  };
  check("Summary", n.summary);
  check("Understanding", n.understanding);
  for (const [k, v] of Object.entries(n.solutions)) check(`Solution: ${tierNames[k] ?? k}`, v);
  check("Timeline", n.timeline);
  n.assumptions.forEach((a, i) => check(`Assumption ${i + 1}`, a));
  check("Terms", n.terms);
  return out;
}

/** Placeholder for a narrative passage withheld from a price-free copy because it mentions a price. */
export const PRICE_WITHHELD = "[Withheld from this copy: the passage mentions a price. The proposal owner has been asked to remove it.]";

/**
 * The narrative with every passage the free-text price scanner flags replaced by `PRICE_WITHHELD` (PROP-05:
 * the reviewer copy has pricing structurally removed, even when a manager typed a price into the prose).
 */
export function redactFlaggedNarrative(n: Narrative): Narrative {
  const clean = (text: string) => (findPriceText(text) ? PRICE_WITHHELD : text);
  return {
    summary: clean(n.summary),
    understanding: clean(n.understanding),
    solutions: Object.fromEntries(Object.entries(n.solutions).map(([k, v]) => [k, clean(v)])),
    timeline: clean(n.timeline),
    assumptions: n.assumptions.map(clean),
    terms: clean(n.terms),
  };
}

/**
 * Field-by-field equality of two narratives over the given option keys (missing solutions count as empty). Never
 * compares JSON strings: the stored narrative comes from a jsonb column, and Postgres reorders object keys, so a
 * string comparison reported "Unsaved changes" on a fresh load.
 */
export function narrativeEquals(a: Narrative, b: Narrative, tierKeys: readonly string[]): boolean {
  const list = (x: readonly string[]) => x.map((v) => v.trim()).filter(Boolean);
  const la = list(a.assumptions);
  const lb = list(b.assumptions);
  return (
    a.summary === b.summary &&
    a.understanding === b.understanding &&
    a.timeline === b.timeline &&
    a.terms === b.terms &&
    la.length === lb.length &&
    la.every((v, i) => v === lb[i]) &&
    tierKeys.every((k) => (a.solutions[k] ?? "") === (b.solutions[k] ?? ""))
  );
}

export function narrativeWordCount(n: Narrative): number {
  const all = [n.summary, n.understanding, ...Object.values(n.solutions), n.timeline, ...n.assumptions].join(" ");
  return all.split(/\s+/).filter(Boolean).length;
}

export { PRIORITY_LABEL, CLASSIFICATION_LABEL };
