/**
 * Deterministic stand-ins for the model, used ONLY by the fake provider (AI_PROVIDER=fake)
 * for projects that have no hand-written fixtures. Everything is derived from the project's
 * own digests and register, quotes are copied from the evidence index (so the mechanical
 * quote check passes), and nothing is invented beyond clearly labelled standard practice.
 * Pure: no I/O.
 */
import type { Block } from "@/modules/specs/model/blocks";
import { blockText } from "@/modules/specs/model/text";
import { deriveDocCode } from "@/modules/specs/model/keys";
import type { EvidenceEntry } from "./quotes";
import {
  AI_SECTION_KEYS,
  HOUSE_OUTLINE,
  type BlindReaderOutput,
  type BlueprintOutput,
  type ConsistencyOutput,
  type GenProvenance,
  type OutlineOutput,
  type QuestionsOutput,
  type SectionDraft,
  type Understanding,
} from "./schemas";

export interface HeuristicProject {
  project: { name: string; code: string; summary: string | null };
  client: { name: string; industry?: string | null };
  sources: { id: string; title: string; digest: { summary: string; openQuestions: string[] } | null }[];
  understanding: { data: Understanding } | null;
  state: { confirmedModules: { code: string; name: string; classification: "keep" | "connect" | "automate" | "build"; purpose: string }[] } | null;
  questions: { status: string; text: string; answer: string; area: string; topicKey: string }[];
}

/**
 * True when the register already settles a gap: an answered (or dismissed) question on the same
 * topic. A settled gap is never written up again as an assumption or an open question, the way a
 * real model reading the answered register would not (the answer is evidence now).
 */
export function isSettled(gap: string, register: HeuristicProject["questions"]): boolean {
  const key = slug(gap);
  const norm = normText(gap);
  if (!norm) return false;
  return register.some((q) => {
    if (q.status !== "answered" && q.status !== "dismissed") return false;
    if (q.topicKey === key) return true;
    const qt = normText(q.text);
    return Boolean(qt) && (qt.includes(norm) || norm.includes(qt));
  });
}

const normText = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const TOOLS: { re: RegExp; name: string }[] = [
  { re: /quickbooks/i, name: "QuickBooks" },
  { re: /\bexcel\b/i, name: "Excel workbook" },
  { re: /google sheet/i, name: "Google Sheet" },
  { re: /spreadsheet/i, name: "Spreadsheet" },
  { re: /\bcrm\b/i, name: "CRM" },
  { re: /salesforce/i, name: "Salesforce" },
  { re: /hubspot/i, name: "HubSpot" },
  { re: /whatsapp/i, name: "WhatsApp" },
  { re: /whiteboard/i, name: "Shop whiteboard" },
  { re: /quotewizard/i, name: "QuoteWizard" },
  { re: /everquote/i, name: "EverQuote" },
  { re: /\badp\b/i, name: "ADP" },
  { re: /shopify/i, name: "Shopify" },
  { re: /stripe/i, name: "Stripe" },
];
const ROLES = /\b(owners?|office manager|office admin|operations (?:manager|director)|sales manager|managers?|technicians?|techs|dispatchers?|agents?|assistants?|captains?|accountants?|customers?|crew|admins?|staff)\b/i;
const MANUAL = /\b(by hand|manual(?:ly)?|re-?typ\w*|re-?key\w*|copies|copy|typed|paper|whiteboard)\b/i;
const GOAL = /\b(want|wants|goal|need|needs|so that|reduce|stop|avoid|never|faster|fair|visible|report)\b/i;
const DATA = /\b(records?|history|list|hours|parts|invoices?|reports?|fields?|leads?|orders?|work orders?|jobs?|vessels?|yachts?|policy)\b/i;
const INTEGRATION = /\b(api|integrat\w*|sync\w*|import\w*|export\w*|connect\w*|csv|feed|vendor)\b/i;
const CONSTRAINT = /\b(deadline|before|budget|must|compliance|only|cannot|can't|offline|no signal|between \d|opt-out|licen[cs]ed)\b/i;
const KEEPISH = /\b(keep|stays?|fine|works|don't want to (?:change|replace)|do not want to (?:change|replace)|must keep|leave .* alone)\b/i;

const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const sentence = (s: string) => s.trim().replace(/\s+/g, " ").replace(/[.;:,]*$/, ".");
/** Month and weekday names stay capitalised whatever position they take in a sentence. */
const CALENDAR = new Set([
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
]);

/** A word that must keep its capital: month/day names, "I", acronyms (QBO) and mixed case (HubSpot, iPhone). */
function keepsCapital(word: string): boolean {
  const w = word.replace(/[^A-Za-z]/g, "");
  if (!w) return false;
  if (CALENDAR.has(w.toLowerCase()) || w === "I") return true;
  return /[A-Z]/.test(w.slice(1));
}

/**
 * Lower-case the first letter for use mid-sentence, unless the first word must keep its capital
 * or opens a name (two capitalised words in a row: "Morgan Hale", "Bluewater Yacht").
 */
export const lowerFirst = (s: string) => {
  if (!s) return s;
  const [first, second = ""] = s.split(/\s+/, 2);
  const name = /^[A-Z]/.test(first) && /^[A-Z][a-z]/.test(second.replace(/[^A-Za-z]/g, ""));
  return keepsCapital(first) || name ? s : s[0].toLowerCase() + s.slice(1);
};

/** Lower-case a role or label ("Office Manager" → "office manager"), keeping month/day names, acronyms and mixed-case words. */
export const lowerCommon = (s: string) =>
  s
    .split(/(\s+)/)
    .map((w) => (/^\s+$/.test(w) || keepsCapital(w) ? w : w.toLowerCase()))
    .join("");
const ev = (e: EvidenceEntry) => ({ evidenceId: e.id, quote: e.quote || e.statement });
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !["the", "and", "for", "what", "which", "who", "how", "does", "are", "with", "this", "that", "when"].includes(w))
    .slice(0, 5)
    .join("_") || "topic";

// ------------------------------------------------------------------ understanding

export function heuristicUnderstanding(p: HeuristicProject, index: readonly EvidenceEntry[]): Understanding {
  const facts = index.filter((e) => e.kind === "source_fact" || e.clientVoice);
  const used = new Set<string>();
  const pick = (re: RegExp, n: number) =>
    facts.filter((e) => re.test(e.statement) && !used.has(e.id)).slice(0, n).map((e) => {
      used.add(e.id);
      return e;
    });

  const goals = facts.filter((e) => GOAL.test(e.statement)).slice(0, 6).map((e, i) => ({ id: `G${i + 1}`, statement: sentence(e.statement), successMeasure: /\d/.test(e.statement) ? sentence(e.statement) : "", evidence: [ev(e)] }));

  const actorsByName = new Map<string, { e: EvidenceEntry; count: string }>();
  for (const e of facts) {
    const m = ROLES.exec(e.statement);
    if (!m) continue;
    const name = titleCase(m[1].replace(/s$/i, "").replace(/^techs?$/i, "Technician"));
    if (!actorsByName.has(name)) actorsByName.set(name, { e, count: (/(\d+|about \d+)\s+\w*\s*$/i.exec(e.statement.slice(0, m.index)) ?? [""])[0].trim() });
  }
  const actors = [...actorsByName].slice(0, 8).map(([name, { e, count }], i) => ({ id: `P${i + 1}`, name, description: sentence(e.statement), headcount: count, evidence: [ev(e)] }));

  const systems = new Map<string, { e: EvidenceEntry; disposition: "keep" | "connect" | "replace" | "unknown" }>();
  for (const e of facts) {
    for (const t of TOOLS) {
      if (!t.re.test(e.statement)) continue;
      const prev = systems.get(t.name);
      const disposition = KEEPISH.test(e.statement) ? "keep" : MANUAL.test(e.statement) || INTEGRATION.test(e.statement) ? "connect" : (prev?.disposition ?? "unknown");
      if (!prev || (prev.disposition === "unknown" && disposition !== "unknown") || disposition === "keep") systems.set(t.name, { e: prev?.e ?? e, disposition });
    }
  }
  const currentSystems = [...systems].map(([name, { e, disposition }], i) => ({ id: `S${i + 1}`, name, usedFor: sentence(e.statement), disposition, evidence: [ev(e)] }));

  const modules: Understanding["modules"] = [];
  const taken = new Set<string>();
  const code = (s: string) => {
    let c = deriveDocCode(s).replace(/[^A-Z0-9]/g, "").slice(0, 5) || "MOD";
    if (c.length < 2) c = `${c}M`;
    let out = c;
    let n = 2;
    while (taken.has(out)) out = `${c.slice(0, 4)}${n++}`;
    taken.add(out);
    return out;
  };
  for (const s of currentSystems.filter((x) => x.disposition === "keep")) {
    modules.push({ id: `M${modules.length + 1}`, code: code(s.name), name: `${s.name} (kept)`, purpose: `Stays as the tool for: ${lowerFirst(s.usedFor)}`, classification: "keep", classificationWhy: "The client said this tool works and should stay.", capabilities: [s.usedFor], evidence: s.evidence });
  }
  const connectFacts = facts.filter((e) => INTEGRATION.test(e.statement) || (MANUAL.test(e.statement) && TOOLS.some((t) => t.re.test(e.statement))));
  if (connectFacts.length) {
    modules.push({ id: `M${modules.length + 1}`, code: code("Data connections"), name: "Data connections", purpose: "Move data between the tools the client keeps so nobody re-types it.", classification: "connect", classificationWhy: "The tools do their jobs; the problem is re-typing between them.", capabilities: connectFacts.slice(0, 5).map((e) => sentence(e.statement)), evidence: connectFacts.slice(0, 3).map(ev) });
  }
  const manualFacts = facts.filter((e) => MANUAL.test(e.statement) && !connectFacts.includes(e));
  if (manualFacts.length) {
    modules.push({ id: `M${modules.length + 1}`, code: code("Workflow automation"), name: "Workflow automation", purpose: "Remove repetitive manual steps while a person stays in control of decisions.", classification: "automate", classificationWhy: "A person repeats the same step by hand today.", capabilities: manualFacts.slice(0, 5).map((e) => sentence(e.statement)), evidence: manualFacts.slice(0, 3).map(ev) });
  }
  const buildFacts = facts.filter((e) => /\b(must|need|needs|should|want|wants)\b/i.test(e.statement) && !connectFacts.includes(e) && !manualFacts.includes(e));
  if (buildFacts.length || !modules.length) {
    modules.push({ id: `M${modules.length + 1}`, code: code(p.project.name), name: `${p.project.name.replace(/\b(platform|portal|system)\b/gi, "").trim() || "Core"} workspace`, purpose: "The part no existing tool covers, built for the roles that use it daily.", classification: "build", classificationWhy: "No tool the client uses today covers these needs.", capabilities: (buildFacts.length ? buildFacts : facts).slice(0, 6).map((e) => sentence(e.statement)), evidence: (buildFacts.length ? buildFacts : facts).slice(0, 3).map(ev) });
  }

  const dataEntities = pick(DATA, 6).map((e, i) => {
    const m = DATA.exec(e.statement);
    return { id: `D${i + 1}`, name: titleCase((m?.[1] ?? "record").replace(/s$/, "")), keyFields: [], systemOfRecord: currentSystems.find((s) => e.statement.toLowerCase().includes(s.name.toLowerCase().split(" ")[0]))?.name ?? "", evidence: [ev(e)] };
  });
  const integrations = facts.filter((e) => INTEGRATION.test(e.statement)).slice(0, 5).map((e, i) => ({ id: `I${i + 1}`, system: TOOLS.find((t) => t.re.test(e.statement))?.name ?? "External system", direction: "two_way" as const, dataExchanged: sentence(e.statement), trigger: "", evidence: [ev(e)] }));
  const constraints = facts.filter((e) => CONSTRAINT.test(e.statement)).slice(0, 6).map((e, i) => ({
    id: `K${i + 1}`,
    kind: /deadline|before|by /i.test(e.statement) ? ("deadline" as const) : /budget|small/i.test(e.statement) ? ("budget" as const) : /compliance|opt-out|licen/i.test(e.statement) ? ("compliance" as const) : /offline|signal|api/i.test(e.statement) ? ("technical" as const) : ("other" as const),
    statement: sentence(e.statement),
    evidence: [ev(e)],
  }));
  const terms = [...new Set(facts.flatMap((e) => e.statement.match(/\b[A-Z]{2,6}\b/g) ?? []))].filter((t) => !["API", "CSV", "AI", "US", "PDF"].includes(t)).slice(0, 8).map((t) => ({ term: t, meaning: "", evidenceId: facts.find((e) => e.statement.includes(t))?.id ?? "" }));

  const areaFor = (text: string) => modules.find((m) => m.capabilities.some((c) => c.toLowerCase().split(" ").filter((w) => w.length > 5).some((w) => text.toLowerCase().includes(w))))?.code ?? (INTEGRATION.test(text) ? "integrations" : ROLES.test(text) ? "people" : "scope");
  const openQs = p.sources.flatMap((s) => s.digest?.openQuestions ?? []);
  // Ids are positional over the digests' open questions (stable across runs); a gap the register
  // already answers is dropped AFTER numbering, so the remaining ids keep their register links.
  const unknowns: Understanding["unknowns"] = openQs
    .slice(0, 8)
    .map((q, i) => ({ id: `U${i + 1}`, area: areaFor(q), gap: sentence(q.replace(/\?$/, "")).replace(/\.$/, "?"), impact: (/api|integrat|licen|compliance|no licensed|what happens/i.test(q) ? "blocking" : "important") as Understanding["unknowns"][number]["impact"], relatedIds: [] as string[] }))
    .filter((x) => !isSettled(x.gap, p.questions));
  unknowns.push({ id: `U${unknowns.length + 1}`, area: "nfr", gap: "No response-time, availability or data-retention targets are stated in the sources.", impact: "important", relatedIds: [] });
  for (const g of goals.filter((x) => !x.successMeasure).slice(0, 2)) unknowns.push({ id: `U${unknowns.length + 1}`, area: "goals", gap: `How the client will measure this goal is not stated: ${g.statement}`, impact: "minor", relatedIds: [g.id] });

  const outOfScopeSignals = facts.filter((e) => KEEPISH.test(e.statement)).slice(0, 5).map((e) => ({ statement: `Replacing the tool named here: ${clip(sentence(e.statement), 160)}`, evidenceId: e.id }));
  const digestSummaries = p.sources.map((s) => s.digest?.summary ?? "").filter(Boolean);
  const projectSummary = [p.project.summary ?? "", ...digestSummaries.map((s) => s.split(/(?<=\.)\s+/).slice(0, 2).join(" "))].filter(Boolean).join(" ").slice(0, 900) || `${p.client.name} asked the company to look at ${p.project.name}.`;
  return { projectSummary, goals, actors, currentSystems, modules, dataEntities, integrations, constraints, terms, unknowns, conflicts: [], outOfScopeSignals };
}

// ------------------------------------------------------------------ questions

export function heuristicQuestions(u: Understanding, register: HeuristicProject["questions"]): QuestionsOutput {
  const asked = new Set(register.map((q) => q.topicKey));
  const qs = u.unknowns
    .map((x) => {
      const topicKey = slug(x.gap);
      const yesNo = /^(is|are|can|do|does|should|will|has|have)\b/i.test(x.gap);
      const text = x.gap.endsWith("?") ? x.gap : `Can you tell us more about this: ${lowerFirst(x.gap.replace(/\.$/, ""))}?`;
      return {
        topicKey,
        area: x.area,
        text,
        whyItMatters: x.impact === "blocking" ? "The answer decides whether this part is in scope and how it is built." : "The answer changes how this part behaves; without it we use the default below.",
        blocking: x.impact === "blocking",
        answerFormat: yesNo ? ("yes_no" as const) : ("short_text" as const),
        options: [],
        defaultAssumption: x.impact === "blocking" ? "" : "The company assumes the simplest option and confirms it at the specification review.",
        resolves: [x.id],
        ambiguityReduction: x.impact === "blocking" ? 3 : x.impact === "important" ? 2 : 1,
        clientEffort: yesNo ? 1 : 2,
      };
    })
    .filter((q) => !asked.has(q.topicKey));
  return { questions: qs.slice(0, 12) };
}

// ------------------------------------------------------------------ blueprint

const words = (s: string, n: number) => s.split(/\s+/).filter(Boolean).slice(0, n).join(" ");

export function heuristicBlueprint(p: HeuristicProject): BlueprintOutput {
  const u = p.understanding?.data;
  const mods = p.state?.confirmedModules.length ? p.state.confirmedModules : (u?.modules ?? []).map((m) => ({ code: m.code, name: m.name, classification: m.classification, purpose: m.purpose }));
  const evOf = (code: string) => u?.modules.find((m) => m.code === code)?.evidence[0]?.evidenceId ?? "";
  const basis = (code: string) => (evOf(code) ? ("client_stated" as const) : ("inferred" as const));
  const kept = (u?.currentSystems ?? []).filter((s) => s.disposition === "keep");
  const byCls = (c: string) => mods.filter((m) => m.classification === c);
  return {
    headline: words(`${p.client.name}: ${u?.goals[0]?.statement.replace(/\.$/, "") ?? "one place for the work you do today"}`, 12),
    situation: words(`You told us how the work runs today: ${lowerFirst(u?.projectSummary ?? `${p.project.name} runs on the tools you have now.`)}`, 70),
    keep: { text: kept.length ? `Keep ${kept.map((s) => s.name).join(", ")}. They do their job today, and the people who use them know them well.` : "Keep the tools your team already relies on until we have seen a real job end to end.", items: kept.map((s) => ({ item: `${s.name}: ${words(s.usedFor, 14)}`, basis: "client_stated" as const, evidenceId: s.evidence[0]?.evidenceId ?? "" })) },
    connect: { text: byCls("connect").length ? "Connect the tools you keep so the same information is typed once and flows to where it is needed. Each kept tool stays the source of truth for its own data." : "Nothing needs connecting until we confirm which tools stay.", items: byCls("connect").map((m) => ({ item: `${m.name}: ${words(m.purpose, 14)}`, basis: basis(m.code), evidenceId: evOf(m.code) })) },
    automate: { text: byCls("automate").length ? "Automate the repetitive steps that follow clear rules. A person still approves anything that involves money or customers." : "Nothing to automate yet: first make the information reliable.", items: byCls("automate").map((m) => ({ item: m.name, approach: "rules" as const, humanCheck: "A person approves anything involving money or customers.", basis: basis(m.code), evidenceId: evOf(m.code) })) },
    build: { text: byCls("build").length ? "Build only the part no existing tool covers, and only if the steps above leave a gap." : "Nothing needs building yet.", items: byCls("build").map((m) => ({ item: m.name, condition: "only if the tools you keep cannot hold this work", basis: basis(m.code), evidenceId: evOf(m.code) })) },
    discovery: (u?.unknowns ?? []).slice(0, 4).map((x) => words(x.gap, 18)).concat(u && u.unknowns.length < 2 ? ["Who signs off on the changes and the order they happen in."] : []).slice(0, 5),
    nextStep: "A scoping engagement: one working session with the people who do the work to walk a real job end to end, plus read access to the tools you keep. You receive a written specification with acceptance criteria and a proposal with options.",
  };
}

// ------------------------------------------------------------------ outline

export function heuristicOutline(p: HeuristicProject): OutlineOutput {
  const u = p.understanding?.data;
  const mods = p.state?.confirmedModules ?? [];
  return {
    documentTitle: `${p.project.name} for ${p.client.name}`,
    subtitle: `What will be built and how each part is accepted.`,
    docCode: (deriveDocCode(p.client.name).replace(/[^A-Z0-9]/g, "") + "XX").slice(0, Math.max(2, Math.min(6, deriveDocCode(p.client.name).length))),
    modules: mods.map((m) => {
      const um = u?.modules.find((x) => x.code === m.code);
      return {
        code: m.code,
        name: m.name,
        classification: m.classification,
        priority: m.classification === "keep" ? ("could" as const) : ("must" as const),
        brief: `${m.purpose || um?.purpose || m.name}. Cover: ${(um?.capabilities ?? []).slice(0, 4).join(" ") || "the users, rules and edge cases from the understanding."}`,
        evidenceIds: (um?.evidence ?? []).map((e) => e.evidenceId),
        dependsOn: [],
      };
    }),
    sections: AI_SECTION_KEYS.map((key) => ({
      key,
      include: key === "migration" ? (u?.dataEntities.length ?? 0) > 0 : key === "reporting" ? false : key === "integrations" ? (u?.integrations.length ?? 0) > 0 : true,
      brief: `${HOUSE_OUTLINE.find((h) => h.key === key)?.title} for ${p.project.name}, from the understanding and the answered questions.`,
      evidenceIds: [],
    })),
    suggestedModules: [],
  };
}

// ------------------------------------------------------------------ sections

const EMPTY: Omit<SectionDraft, "sectionKey" | "classification"> = {
  paragraphs: [],
  bullets: [],
  tables: [],
  diagrams: [],
  requirements: [],
  stories: [],
  nfrs: [],
  useCases: [],
  edgeCases: [],
  acceptance: { milestone: "", conditions: [] },
  glossary: [],
  assumptions: [],
  risks: [],
  openQuestions: [],
  outOfScope: [],
};

const stated = (e: { evidenceId: string; quote: string } | undefined, note = ""): GenProvenance =>
  e ? { kind: "client_stated", evidenceId: e.evidenceId, quote: e.quote, note: "" } : { kind: "inferred", evidenceId: "", quote: "", note: note || "Inferred from the project understanding." };
const practice = (note: string): GenProvenance => ({ kind: "standard_practice", evidenceId: "", quote: "", note });
const tbl = (caption: string, columns: string[], rows: string[][]) => ({ anchor: "", caption, columns, rows });

export function heuristicSection(p: HeuristicProject, outline: OutlineOutput, key: string): SectionDraft {
  const u = p.understanding?.data;
  const d: SectionDraft = { ...structuredClone(EMPTY), sectionKey: key, classification: "none" };
  if (!u) {
    d.paragraphs.push({ anchor: "", text: "The project understanding was not available when this section was written.", tone: "warning" });
    return d;
  }
  const mods = outline.modules;
  const persona = u.actors[0]?.name ?? "Team member";
  const kept = u.currentSystems.filter((x) => x.disposition === "keep");
  switch (key) {
    case "executive_summary":
      d.paragraphs.push({ anchor: "", text: u.projectSummary, tone: "plain" });
      d.paragraphs.push({
        anchor: "",
        text: `This specification keeps ${kept.map((s) => s.name).join(", ") || "the tools that work"}, connects what is re-typed today, automates repeated manual steps and builds only ${mods.filter((m) => m.classification === "build").map((m) => m.name).join(", ") || "what is missing"}.`,
        tone: "plain",
      });
      d.paragraphs.push({ anchor: "", text: "What this document is not: it is not a contract, a price or a delivery date. Those are in the signed agreement.", tone: "note" });
      break;
    case "context_goals":
      d.paragraphs.push({ anchor: "", text: u.projectSummary, tone: "plain" });
      d.tables.push(tbl("Goals", ["Goal", "How we will know", "Owner"], u.goals.map((g) => [g.statement, g.successMeasure || "To be agreed (see open questions)", u.actors[0]?.name ?? "Client"])));
      for (const g of u.goals.filter((x) => !x.successMeasure).slice(0, 2)) d.openQuestions.push({ anchor: "", text: `How will you know this goal is met: ${g.statement}`, blocking: false, whyItMatters: "Acceptance needs a measure.", defaultAssumption: "The company proposes a measure at the specification review." });
      break;
    case "stakeholders":
      d.tables.push(tbl("Stakeholders", ["Role", "Person", "Uses the system for", "Decision authority", "Signs off"], u.actors.map((a, i) => [a.name, a.headcount || "", words(a.description, 18), i === 0 ? "Approves scope" : "Day-to-day use", i === 0 ? "Yes" : ""])));
      for (const a of u.actors) d.paragraphs.push({ anchor: "", text: `${a.name}: ${a.description}`, tone: "plain" });
      break;
    case "scope":
      for (const m of mods) d.paragraphs.push({ anchor: "", text: `${m.name} (${m.classification}): ${m.brief.split(". Cover:")[0]}.`, tone: "plain" });
      for (const s of kept) {
        d.requirements.push({ anchor: "", localId: `SC-R${d.requirements.length + 1}`, kind: "functional", title: `${s.name} stays in use`, statement: `The ${s.name} shall remain the system the client uses for this work.`, rationale: words(s.usedFor, 30), priority: "must", classification: "keep", provenance: stated(s.evidence[0]) });
      }
      d.outOfScope = [...u.outOfScopeSignals.map((o) => ({ item: o.statement, later: false, evidenceId: o.evidenceId })), { item: "Changes to the tools the client keeps, beyond the connections described here", later: false, evidenceId: "" }, { item: "Reporting beyond the lists described in each module", later: true, evidenceId: "" }];
      break;
    case "glossary":
      d.glossary = [...u.terms.map((t) => ({ anchor: "", term: t.term, definition: t.meaning || `${t.term} as the client uses it; definition to be confirmed.` })), ...u.actors.map((a) => ({ anchor: "", term: a.name, definition: words(a.description, 50) }))];
      break;
    case "acd":
      d.assumptions = u.unknowns.filter((x) => x.impact !== "blocking" && !isSettled(x.gap, p.questions)).slice(0, 6).map((x) => ({ anchor: "", text: `We assume the simplest answer to: ${x.gap}`, impactIfWrong: "The affected requirements change.", owner: "client" as const, validateBy: "Specification review" }));
      d.tables.push(tbl("Constraints", ["ID", "Constraint", "Source"], u.constraints.map((c, i) => [`CON-${String(i + 1).padStart(3, "0")}`, c.statement, c.evidence[0]?.evidenceId ?? ""])));
      d.tables.push(tbl("Dependencies", ["ID", "Dependency", "Owner", "Needed by"], kept.map((s, i) => [`DEP-${String(i + 1).padStart(3, "0")}`, `Access to ${s.name}`, "Client", "Start of build"])));
      break;
    case "system_overview":
      d.paragraphs.push({ anchor: "", text: `The new parts sit next to the tools the client keeps (${kept.map((s) => s.name).join(", ") || "none named"}). Each kept tool stays the system of record for its data.`, tone: "plain" });
      d.diagrams.push({ anchor: "", caption: "Context", mermaid: `flowchart LR\n  users[People who use it] --> app[New system]\n${kept.map((s, i) => `  app <--> k${i}[${s.name.replace(/[[\]]/g, "")}]`).join("\n")}` });
      d.bullets = ["One record per item of work, typed once.", "Every change is recorded with who made it and when.", "Kept tools stay the source of truth for their own data."];
      break;
    case "data_model":
      d.paragraphs.push({ anchor: "", text: "Conventions: every record has a permanent id, created and updated timestamps, and who changed it. Nothing is hard-deleted.", tone: "plain" });
      for (const e of u.dataEntities.slice(0, 4)) d.tables.push(tbl(e.name, ["Field", "Type", "Rules", "Notes"], [["id", "id", "Permanent, never reused", ""], ...(e.keyFields.length ? e.keyFields : ["name"]).map((f) => [f, "text", "Required", ""])]));
      break;
    case "integrations": {
      // Titles must be unique within the section (requirement-quality check): two
      // integrations with the same system get their direction (then a number) appended.
      const unique = uniqueTitles();
      u.integrations.forEach((i, n) => {
        const way = i.direction.replace("_", " ");
        d.requirements.push({ anchor: "", localId: `INT-R${n * 2 + 1}`, kind: "interface", title: unique(`${i.system} exchange`, way), statement: `When a record changes in the new system, the system shall send the change to ${i.system} within 5 minutes.`, rationale: words(i.dataExchanged, 30), priority: "must", classification: "connect", provenance: stated(i.evidence[0]) });
        d.requirements.push({ anchor: "", localId: `INT-R${n * 2 + 2}`, kind: "interface", title: unique(`${i.system} failure alert`, way), statement: `If an exchange with ${i.system} fails 3 times in a row, then the system shall alert the operations owner and keep the change queued.`, rationale: "", priority: "should", classification: "connect", provenance: practice("Retry with alerting is standard for integrations.") });
      });
      d.tables.push(tbl("Interfaces", ["System", "Direction", "Data", "Auth", "Frequency", "Source of truth", "If it fails"], u.integrations.map((i) => [i.system, i.direction.replace("_", " "), words(i.dataExchanged, 16), "To be confirmed", i.trigger || "On change", i.system, "Retry, then alert"])));
      break;
    }
    case "nfr":
      d.nfrs = [
        { anchor: "", localId: "N1", title: "Page response time", category: "performance", statement: "List and detail pages respond within the threshold.", metric: "Server response time of list and detail pages", threshold: "95th percentile at or under 1,500 ms", condition: "20 concurrent users, office broadband", method: "k6 load test in UAT, three runs", priority: "should", provenance: practice("Common web response target; the client gave no number.") },
        { anchor: "", localId: "N2", title: "Availability", category: "availability", statement: "The system is available during business hours.", metric: "Monthly uptime of the web application", threshold: "99.5% per calendar month", condition: "Excluding announced maintenance windows", method: "External uptime monitor, monthly report", priority: "should", provenance: practice("Typical availability target for a business application.") },
        { anchor: "", localId: "N3", title: "Accessibility", category: "accessibility", statement: "Screens meet WCAG 2.2 AA.", metric: "Automated and manual accessibility checks", threshold: "0 serious or critical axe violations", condition: "All screens in scope, light and dark themes", method: "axe-core scan plus keyboard walk-through in UAT", priority: "must", provenance: practice("WCAG 2.2 AA is the company's default.") },
      ];
      break;
    case "security":
      d.requirements.push({ anchor: "", localId: "SEC-R1", kind: "security", title: "Role-based access", statement: "The system shall limit each action to the roles listed in the module permissions tables.", rationale: "", priority: "must", classification: "none", provenance: practice("Least-privilege access.") });
      d.requirements.push({ anchor: "", localId: "SEC-R2", kind: "security", title: "Audit trail", statement: "The system shall record who changed each record and when.", rationale: "", priority: "must", classification: "none", provenance: practice("Audit trails are standard for business records.") });
      d.nfrs.push({ anchor: "", localId: "SEC-N1", title: "Backup and restore", category: "reliability", statement: "Data is recoverable after a failure.", metric: "Recovery point and recovery time", threshold: "At most 24 hours of data lost; service restored within 4 hours", condition: "Full restore of the production database", method: "Restore drill before go-live", priority: "must", provenance: practice("Standard backup objective for business data.") });
      break;
    case "migration":
      d.tables.push(tbl("Client inputs", ["#", "Item", "Format", "Owner", "Needed by"], u.dataEntities.slice(0, 5).map((e, i) => [String(i + 1), `Current ${lowerCommon(e.name)} records`, e.systemOfRecord || "Spreadsheet export", "Client", "Start of build"])));
      d.paragraphs.push({ anchor: "", text: "Records are imported once before go-live and reconciled against the source counts; the client signs off the reconciliation.", tone: "plain" });
      break;
    case "reporting":
      d.tables.push(tbl("Reports", ["Code", "Report", "Question it answers", "Audience", "Refresh"], [["R1", "Open work", "What is open and who has it?", u.actors[0]?.name ?? "Manager", "Live"]]));
      break;
    case "risks":
      d.risks = [
        { anchor: "", text: "People keep using the old way (spreadsheets, messages) alongside the new system.", likelihood: "medium", impact: "high", mitigation: "Introduce the system role by role and retire the old tool on a fixed date.", owner: "both" },
        { anchor: "", text: "Existing data is incomplete or inconsistent when it is imported.", likelihood: "medium", impact: "medium", mitigation: "Run a trial import early and agree the clean-up list with the client.", owner: "client" },
        ...u.unknowns.filter((x) => x.impact === "blocking").slice(0, 2).map((x) => ({ anchor: "", text: `Open blocking question: ${x.gap}`, likelihood: "medium" as const, impact: "high" as const, mitigation: "Answer it before the specification is baselined.", owner: "client" as const })),
      ];
      break;
    case "milestones":
      d.paragraphs.push({ anchor: "", text: "Milestones are counted in weeks from kickoff; dates are agreed in the signed agreement.", tone: "plain" });
      d.bullets = mods.map((m, i) => `Milestone ${i + 1} (weeks ${i * 2 + 1}-${i * 2 + 2} from kickoff): ${m.name}; accepted when its Must stories pass UAT.`);
      d.paragraphs.push({ anchor: "", text: "Slippage policy: Could items are deferred first; Must items and data migration are never cut.", tone: "plain" });
      break;
    case "testing_acceptance":
      d.paragraphs.push({ anchor: "", text: "UAT uses scripted scenarios written from the acceptance criteria. Signing this specification and accepting the delivery are separate events.", tone: "plain" });
      d.tables.push(tbl("Acceptance matrix", ["Module", "Acceptance reference", "Evidenced by", "Signed by"], mods.map((m) => [m.name, `Module acceptance, ${m.name}`, "UAT run report", u.actors[0]?.name ?? "Client"])));
      d.tables.push(tbl("Defect severity", ["Severity", "Definition", "Response", "Resolution target"], [["Critical", "Work cannot continue", "4 business hours", "2 business days"], ["Major", "A workaround exists", "1 business day", "5 business days"], ["Minor", "Cosmetic", "5 business days", "Next release"]]));
      d.bullets = ["Acceptance criteria pass in UAT.", "Data is migrated and reconciled.", "The people who use it have been introduced to it."];
      break;
    default:
      if (key.startsWith("module:")) return moduleSection(u, outline, key, persona, p.questions);
  }
  return d;
}

/**
 * Titles must be unique within a module or section (requirement-quality check, `duplicate_title`
 * covers requirements, stories and NFRs together). Returns a namer that keeps the base title
 * when free, else adds the qualifier, then a number.
 */
function uniqueTitles(): (base: string, qualifier: string) => string {
  const taken = new Set<string>();
  const key = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const claim = (t: string) => {
    if (taken.has(key(t))) return false;
    taken.add(key(t));
    return true;
  };
  return (base, qualifier) => {
    if (claim(base)) return base;
    if (claim(`${base} (${qualifier})`)) return `${base} (${qualifier})`;
    for (let k = 2; ; k++) if (claim(`${base} (${qualifier} ${k})`)) return `${base} (${qualifier} ${k})`;
  };
}

function moduleSection(u: Understanding, outline: OutlineOutput, key: string, persona: string, register: HeuristicProject["questions"]): SectionDraft {
  const code = key.slice(7);
  const m = outline.modules.find((x) => x.code === code);
  const um = u.modules.find((x) => x.code === code);
  const cls = m?.classification ?? um?.classification ?? "build";
  const rawCaps = um?.capabilities.length ? um.capabilities : [m?.brief ?? "the work described in the outline"];
  // The same capability stated twice in the sources becomes one requirement.
  const caps = [...new Map(rawCaps.map((c) => [c.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(), c])).values()];
  const unique = uniqueTitles();
  const name = m?.name ?? code;
  const d: SectionDraft = { ...structuredClone(EMPTY), sectionKey: key, classification: cls };
  d.paragraphs.push({ anchor: "", text: `${name} is used by ${u.actors.slice(0, 3).map((a) => lowerCommon(a.name)).join(", ") || "the team"}. ${um?.purpose ?? m?.brief ?? ""}`.trim(), tone: "plain" });
  caps.slice(0, 5).forEach((c, i) => {
    d.requirements.push({
      anchor: "",
      localId: `${code}-R${i + 1}`,
      kind: i === caps.length - 1 && caps.length > 2 ? "business_rule" : "functional",
      title: unique(words(c.replace(/^the client (needs|wants)( to)?\s*/i, "").replace(/\.$/, ""), 9), name),
      statement: `The system shall provide this capability in ${name}: ${lowerFirst(c.replace(/\.$/, ""))}.`,
      rationale: "",
      priority: i < 3 ? "must" : "should",
      classification: cls,
      provenance: stated(i < (um?.evidence.length ?? 0) ? um!.evidence[i] : undefined),
    });
  });
  d.requirements.push({ anchor: "", localId: `${code}-R${caps.length + 1}`, kind: "permission", title: unique("Role-based access", name), statement: `The system shall restrict changes in ${name} to the roles listed in the permissions table.`, rationale: "", priority: "must", classification: cls, provenance: practice("Least-privilege access by role.") });
  d.stories = caps.slice(0, 3).map((c, i) => ({
    anchor: "",
    localId: `${code}-S${i + 1}`,
    title: unique(words(c.replace(/^the client (needs|wants)( to)?\s*/i, "").replace(/\.$/, ""), 8), `${lowerCommon(persona)} story`),
    asA: lowerCommon(persona),
    iWant: lowerFirst(c.replace(/\.$/, "")),
    soThat: lowerFirst(u.goals[i % Math.max(1, u.goals.length)]?.statement.replace(/\.$/, "") ?? "the work is recorded once"),
    priority: "must" as const,
    classification: cls,
    satisfies: [`${code}-R${i + 1}`],
    provenance: stated(um?.evidence[i]),
    criteria: [
      { kind: "happy" as const, given: `a signed-in ${lowerCommon(persona)} with access to ${name}`, when: "they complete the step and save", then: "the record is saved and appears in the list within 2 seconds" },
      { kind: "negative" as const, given: "a required field is empty", when: "they save", then: "the system shows \"Complete the required fields\" and nothing is saved" },
      { kind: "boundary" as const, given: "the list already holds 500 records", when: "they open the list", then: "the first 50 records appear and the rest load on scroll" },
    ],
  }));
  d.useCases.push({ anchor: "", name: `Record work in ${name}`, actors: u.actors.slice(0, 2).map((a) => a.name).join(", ") || persona, steps: [`${persona}: opens ${name} and starts a new record.`, "The system: checks the required fields and saves the record.", `${u.actors[1]?.name ?? persona}: reviews the record and confirms it.`] });
  d.edgeCases = ["A required field is empty: rejected with \"Complete the required fields\"; nothing is saved.", "Two people edit the same record: the second save is refused with \"This record changed; reload to see the latest\"; the first save stays.", "A user without permission tries to change a record: rejected with \"You do not have access to this action\"; the record is unchanged."];
  d.tables.push(tbl("Permissions", ["Action", ...u.actors.slice(0, 3).map((a) => a.name)], [["View", ...u.actors.slice(0, 3).map(() => "Yes")], ["Create and edit", ...u.actors.slice(0, 3).map((_, i) => (i === 0 ? "Yes" : ""))]]));
  d.acceptance = { milestone: String(outline.modules.findIndex((x) => x.code === code) + 1), conditions: ["Every Must story passes its acceptance criteria in 10 of 10 scripted UAT runs.", "No open defect of severity Critical or Major."] };
  d.openQuestions = u.unknowns.filter((x) => x.area === code && !isSettled(x.gap, register)).map((x) => ({ anchor: "", text: x.gap, blocking: x.impact === "blocking", whyItMatters: "It changes how this module behaves.", defaultAssumption: "The simplest option, confirmed at the specification review." }));
  return d;
}

// ------------------------------------------------------------------ review passes and rewrite

export function heuristicConsistency(_blocks: readonly Block[], _idToAnchor: ReadonlyMap<string, string>): ConsistencyOutput {
  // The deterministic lint already reports structural problems; the stand-in invents nothing.
  return { findings: [] };
}

export function heuristicBlindReader(blocks: readonly Block[], headingId: string, code: string, idToAnchor: ReadonlyMap<string, string>, persona: "developer" | "estimator"): BlindReaderOutput {
  const start = blocks.findIndex((b) => b.id === headingId);
  const guesses: BlindReaderOutput["guesses"] = [];
  for (let i = start + 1; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type === "heading" && b.level <= 2) break;
    if ((b.type === "requirement" || b.type === "user_story") && !/\d/.test(blockText(b)) && guesses.length < 3) {
      guesses.push({
        anchor: idToAnchor.get(b.id) ?? "",
        category: persona === "estimator" ? "volume" : "behaviour",
        question: persona === "estimator" ? `How many records or users does "${b.title}" need to handle?` : `What exactly happens after "${b.title}" is saved, and who is told?`,
        wouldAssume: persona === "estimator" ? "Up to 1,000 records and 20 users." : "The record is saved and nobody is notified.",
        severity: guesses.length === 0 ? "major" : "minor",
      });
    }
  }
  return { moduleCode: code, estimable: guesses.length ? "with_guesses" : "yes", guesses };
}

/** Reverse-assemble a section so unchanged items keep their anchors; the instruction becomes an open question for a person. */
export function heuristicRewrite(section: readonly Block[], instruction: string, sectionKey: string): SectionDraft {
  const head = section[0];
  const d: SectionDraft = { ...structuredClone(EMPTY), sectionKey, classification: head?.type === "heading" && head.classification ? head.classification : "none" };
  const prov = (p: { kind: GenProvenance["kind"]; quote?: string; note?: string }): GenProvenance => ({ kind: p.kind === "client_stated" ? "inferred" : p.kind, evidenceId: "", quote: "", note: p.note || (p.kind === "client_stated" ? `Client said: ${p.quote ?? ""}` : "") });
  section.forEach((b, i) => {
    const anchor = `B${String(i + 1).padStart(3, "0")}`;
    switch (b.type) {
      case "paragraph":
        d.paragraphs.push({ anchor, text: b.content.map((c) => c.text).join(""), tone: "plain" });
        break;
      case "callout":
        d.paragraphs.push({ anchor, text: b.content.map((c) => c.text).join(""), tone: b.tone });
        break;
      case "table":
        d.tables.push({ anchor, caption: b.caption, columns: b.rows[0] ?? [], rows: b.rows.slice(1) });
        break;
      case "requirement":
        d.requirements.push({ anchor, localId: b.id, kind: "functional", title: b.title, statement: b.statement, rationale: b.rationale, priority: b.priority, classification: b.classification ?? "none", provenance: prov(b.provenance) });
        break;
      case "user_story":
        d.stories.push({ anchor, localId: b.id, title: b.title, asA: b.asA, iWant: b.iWant, soThat: b.soThat, priority: b.priority, classification: b.classification ?? "none", satisfies: b.traces, provenance: prov(b.provenance), criteria: b.acceptanceCriteria.map((c) => ({ kind: c.kind, given: c.given, when: c.when, then: c.then })) });
        break;
      case "nfr":
        d.nfrs.push({ anchor, localId: b.id, title: b.title, category: b.category, statement: b.statement, metric: b.metric, threshold: b.threshold, condition: b.condition, method: b.method, priority: b.priority, provenance: prov(b.provenance) });
        break;
      default:
        break;
    }
  });
  d.openQuestions.push({ anchor: "", text: `Rewrite requested: ${instruction.slice(0, 600)}`, blocking: false, whyItMatters: "The simulated engine (no AI key connected) cannot rewrite text, so the instruction is recorded here for a person to apply.", defaultAssumption: "The section stays as written until a person applies the instruction." });
  return d;
}
