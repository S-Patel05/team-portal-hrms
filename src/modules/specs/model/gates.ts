/**
 * Completeness gates for baselining (SPEC-08). Deterministic and computed in code; the
 * server re-evaluates them at baseline time and at change-request approval, so a UI that
 * lies cannot baseline an incomplete spec. CLIENT-SAFE and pure.
 */
import { inlineToText, isRequirementLike, type Block } from "./blocks";
import { blockText } from "./text";

export type GateId =
  | "open_questions"
  | "acceptance_criteria"
  | "nfr_measurable"
  | "glossary"
  | "assumptions"
  | "out_of_scope"
  | "requirements_complete";

export interface GateIssue {
  blockId: string | null;
  label: string;
}

export interface GateResult {
  id: GateId;
  title: string;
  passed: boolean;
  /** One line explaining what passing means. */
  rule: string;
  issues: GateIssue[];
}

export interface GateReport {
  passed: boolean;
  gates: GateResult[];
  failing: number;
}

/** Acronyms common enough that a glossary entry would be noise. */
const COMMON_ACRONYMS = new Set([
  "API", "APIS", "UI", "UX", "URL", "ID", "IDS", "PDF", "HTTP", "HTTPS", "JSON", "SQL", "CSV", "XLSX", "UTC", "PKT", "ET", "EST", "EDT",
  "USD", "PKR", "OK", "AI", "IT", "US", "USA", "FAQ", "PM", "AM", "CEO", "CTO", "HR", "QA", "UAT", "LAN", "WAN", "OS", "DB", "SMS", "PIN",
  "REST", "HTML", "CSS", "JS", "TS", "SSO", "MFA", "OTP", "TLS", "SSL", "DNS", "IP", "VPN", "GDPR", "WCAG", "AA", "AAA", "ISO", "P50", "P95", "P99",
  "MVP", "SLA", "KPI", "KPIS", "N/A", "NA", "TBD", "REQ", "NFR", "CR",
]);

const ACRONYM_RE = /\b[A-Z][A-Z0-9]{1,6}s?\b/g;

/** Terms a glossary entry covers: the term itself plus any parenthesised acronym ("Kitchen Display System (KDS)"). */
export function glossaryCovers(blocks: readonly Block[]): Set<string> {
  const covered = new Set<string>();
  for (const b of blocks) {
    if (b.type !== "glossary_term") continue;
    const term = b.term.trim();
    if (!term) continue;
    covered.add(term.toUpperCase());
    for (const m of term.matchAll(/\(([^)]+)\)/g)) covered.add(m[1].trim().toUpperCase());
    const bare = term.replace(/\([^)]*\)/g, "").trim();
    if (bare) covered.add(bare.toUpperCase());
  }
  return covered;
}

/** Acronyms used in requirement-like text that the glossary does not define. */
export function undefinedAcronyms(blocks: readonly Block[]): Map<string, string[]> {
  const covered = glossaryCovers(blocks);
  const missing = new Map<string, string[]>();
  for (const b of blocks) {
    if (!isRequirementLike(b) || b.status === "withdrawn") continue;
    const text = blockText(b).replace(/\b(REQ|US|NFR)-[A-Z0-9]+-\d+\b/g, "");
    for (const m of text.matchAll(ACRONYM_RE)) {
      const raw = m[0].replace(/s$/, "");
      // Tokens with a digit after the first letter are codes or slip numbers (B14, REM2), not acronyms.
      if (raw.length < 2 || COMMON_ACRONYMS.has(raw) || /^\d/.test(raw) || /\d/.test(raw.slice(1)) || covered.has(raw)) continue;
      const list = missing.get(raw) ?? [];
      if (!list.includes(b.id)) list.push(b.id);
      missing.set(raw, list);
    }
  }
  return missing;
}

function label(b: Block): string {
  if (isRequirementLike(b)) return `${b.reqKey ?? "New"} ${b.title || "(untitled)"}`.trim();
  const t = blockText(b).split("\n")[0];
  return t.length > 90 ? `${t.slice(0, 87)}…` : t || "(empty)";
}

export function evaluateGates(blocks: readonly Block[]): GateReport {
  const active = blocks.filter((b) => !isRequirementLike(b) || b.status !== "withdrawn");

  const openQ: GateIssue[] = active
    .filter((b) => b.type === "open_question" && b.blocking && b.status === "open")
    .map((b) => ({ blockId: b.id, label: label(b) }));

  const ac: GateIssue[] = [];
  for (const b of active) {
    if (b.type !== "user_story") continue;
    const complete = b.acceptanceCriteria.filter((c) => c.given.trim() && c.when.trim() && c.then.trim());
    if (complete.length === 0) ac.push({ blockId: b.id, label: `${label(b)}: no complete Given/When/Then criterion` });
    else if (complete.length < b.acceptanceCriteria.length) ac.push({ blockId: b.id, label: `${label(b)}: a criterion is missing Given, When or Then` });
  }

  const nfr: GateIssue[] = [];
  for (const b of active) {
    if (b.type !== "nfr") continue;
    const missing = (["metric", "threshold", "method"] as const).filter((f) => !b[f].trim());
    if (missing.length) nfr.push({ blockId: b.id, label: `${label(b)}: missing ${missing.join(", ")}` });
    // Measurable means a number to test against ("p95 under 300 ms", "99.9%", "WCAG 2.2 AA"),
    // not an adjective like "fast" — the same rule GENERATION's readiness check applies.
    else if (!/\d/.test(b.threshold)) nfr.push({ blockId: b.id, label: `${label(b)}: the threshold has no number to measure against` });
  }

  const glossary: GateIssue[] = [];
  for (const b of active) {
    if (b.type === "glossary_term" && (!b.term.trim() || !b.definition.trim())) glossary.push({ blockId: b.id, label: `Glossary entry "${b.term || "(blank)"}" has no definition` });
  }
  for (const [acronym, ids] of undefinedAcronyms(active)) {
    glossary.push({ blockId: ids[0] ?? null, label: `"${acronym}" is used but not defined in the glossary` });
  }

  const assumptions: GateIssue[] = active
    .filter((b) => b.type === "assumption" && !b.acknowledged)
    .map((b) => ({ blockId: b.id, label: `Not acknowledged: ${label(b)}` }));

  const oos: GateIssue[] = [];
  const oosHeadings = active.filter((b) => b.type === "heading" && b.role === "out_of_scope");
  const hasOosContent = oosHeadings.some((h) =>
    active.some(
      (b) =>
        b.parentId === h.id &&
        ((b.type === "list" && b.items.some((i) => inlineToText(i).trim())) ||
          (b.type === "paragraph" && inlineToText(b.content).trim()) ||
          (b.type === "table" && b.rows.length > 0)),
    ),
  );
  if (!hasOosContent) {
    oos.push({
      blockId: oosHeadings[0]?.id ?? null,
      label: oosHeadings.length ? "The out-of-scope section is empty" : "Add a section marked “Out of scope” listing what is excluded",
    });
  }

  const req: GateIssue[] = [];
  for (const b of active) {
    if (!isRequirementLike(b)) continue;
    if (!b.title.trim()) req.push({ blockId: b.id, label: `${label(b)}: needs a title` });
    if (b.type === "requirement" && !b.statement.trim()) req.push({ blockId: b.id, label: `${label(b)}: needs a statement` });
    if (b.type === "nfr" && !b.statement.trim()) req.push({ blockId: b.id, label: `${label(b)}: needs a statement` });
    if (b.type === "user_story" && (!b.asA.trim() || !b.iWant.trim() || !b.soThat.trim())) req.push({ blockId: b.id, label: `${label(b)}: complete "As a / I want / so that"` });
    if (!b.reqKey) req.push({ blockId: b.id, label: `${label(b)}: save the draft to allocate a permanent key` });
  }
  if (!active.some(isRequirementLike)) req.push({ blockId: null, label: "The spec has no requirements or user stories yet" });

  const gates: GateResult[] = [
    { id: "open_questions", title: "No blocking open questions", rule: "Every blocking open question is answered or turned into an acknowledged assumption.", issues: openQ, passed: openQ.length === 0 },
    { id: "acceptance_criteria", title: "Every story has acceptance criteria", rule: "Each user story has at least one complete Given / When / Then criterion.", issues: ac, passed: ac.length === 0 },
    { id: "nfr_measurable", title: "Non-functional requirements are measurable", rule: "Each NFR states a metric, a numeric threshold and a verification method.", issues: nfr, passed: nfr.length === 0 },
    { id: "glossary", title: "Glossary covers defined terms", rule: "Every acronym used in requirements is defined, and every glossary entry has a definition.", issues: glossary, passed: glossary.length === 0 },
    { id: "assumptions", title: "Assumptions acknowledged", rule: "Every assumption is reviewed and acknowledged by the team.", issues: assumptions, passed: assumptions.length === 0 },
    { id: "out_of_scope", title: "Out of scope is listed", rule: "A section marked “Out of scope” lists what this engagement excludes.", issues: oos, passed: oos.length === 0 },
    { id: "requirements_complete", title: "Requirements are complete and keyed", rule: "Every requirement has a title, a statement and a permanent key.", issues: req, passed: req.length === 0 },
  ];
  const failing = gates.filter((g) => !g.passed).length;
  return { passed: failing === 0, gates, failing };
}
