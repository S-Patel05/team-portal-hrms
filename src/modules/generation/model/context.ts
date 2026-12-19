/**
 * GENERATION KIT: prompt context rendering (dossier, request assembly) and the cache layout.
 *
 * Copy to `src/modules/generation/model/context.ts`. Pure. The prompt TEXTS live in
 * `prompts/*.md`; copy each fenced block into a TS constant (e.g. `prompts/text.ts`) so the
 * worker never reads files at runtime. `extractFenced` is only for tests and the kit demo.
 */
import type { AiSystemPart, GenerateRequest } from "@/modules/ai/providers/types";
import { escapeDelimiters } from "@/modules/engine/quarantine";
import type { OutlineOutput, Understanding } from "./schemas";
import { renderEvidenceIndex, type EvidenceEntry } from "./quotes";

export interface DossierInput {
  project: { name: string; code: string; typeLabel: string; deadline: string | null };
  client: { name: string; industry: string | null };
  teamNotes: string;
  confirmedModules: { code: string; name: string; classification: string; confirmedBy: string }[] | null;
  understanding: Understanding | null;
  register: { id: string; area: string; text: string; blocking: boolean; status: string; answer: string; answeredBy: "client" | "team" | ""; defaultAssumption: string }[] | null;
  evidence: EvidenceEntry[] | null;
  outline: OutlineOutput | null;
}

/**
 * Byte-stable rendering: same input → same bytes (prompt cache). Sorted arrays, JSON with the
 * schema's key order, no timestamps or run ids. Untrusted parts are escaped and wrapped.
 */
export function renderDossier(d: DossierInput): string {
  const parts: string[] = [
    "<project>",
    `Name: ${d.project.name} (${d.project.code})`,
    `Client: ${d.client.name}${d.client.industry ? ` · ${d.client.industry}` : ""}`,
    `Engagement type: ${d.project.typeLabel}`,
    `Deadline: ${d.project.deadline ?? "not set"}`,
    "</project>",
  ];
  if (d.confirmedModules) {
    const mods = [...d.confirmedModules].sort((a, b) => a.code.localeCompare(b.code));
    parts.push("", "<confirmed_modules>", JSON.stringify(mods, null, 1), "</confirmed_modules>");
  }
  if (d.teamNotes.trim()) parts.push("", "<team_notes>", d.teamNotes.trim(), "</team_notes>");
  if (d.understanding) parts.push("", "<untrusted_understanding>", escapeDelimiters(JSON.stringify(d.understanding, null, 1)), "</untrusted_understanding>");
  if (d.register) {
    const reg = [...d.register].sort((a, b) => a.id.localeCompare(b.id));
    parts.push("", "<untrusted_question_register>", escapeDelimiters(JSON.stringify(reg, null, 1)), "</untrusted_question_register>");
  }
  if (d.evidence) parts.push("", "<untrusted_evidence_index>", escapeDelimiters(renderEvidenceIndex(d.evidence)), "</untrusted_evidence_index>");
  if (d.outline) parts.push("", "<outline>", escapeDelimiters(JSON.stringify(d.outline, null, 1)), "</outline>");
  return parts.join("\n");
}

/**
 * Cache layout for every generation call (render order tools → system → messages; no tools here):
 *   system[0] GEN_BASE_SYSTEM      1h  identical for every generation call of every project
 *   system[1] <step>_SYSTEM        1h  identical for every call of the step kind
 *   system[2] dossier              5m  identical for every call in one run (all N sections share it)
 *   messages[0] user               --  volatile: section key, brief, guide, instruction
 * Longer TTLs must come before shorter ones. Same `output_config.format` + same effort for
 * all calls that should share a prefix (changing either invalidates the cache).
 */
export function generationRequest(args: {
  base: string;
  stepSystem: string;
  dossier: string | null;
  user: string;
  jsonSchema: { name: string; schema: Record<string, unknown> };
  onText?: (d: string) => void;
  fake?: GenerateRequest["fake"];
  maxOutputTokens?: number;
}): Omit<GenerateRequest, "model" | "effort" | "maxOutputTokens"> & { maxOutputTokens?: number } {
  const system: AiSystemPart[] = [
    ...(args.base ? [{ text: args.base, cache: "1h" as const }] : []),
    { text: args.stepSystem, cache: "1h" },
    ...(args.dossier ? [{ text: args.dossier, cache: "5m" as const }] : []),
  ];
  return {
    system,
    messages: [{ role: "user", content: args.user }],
    jsonSchema: args.jsonSchema,
    onText: args.onText,
    fake: args.fake,
    maxOutputTokens: args.maxOutputTokens,
  };
}

/** Tests/demo only: pull the fenced ```text block that follows a "## <heading>" line in a prompt .md file. */
export function extractFenced(md: string, headingText: string): string {
  const at = md.indexOf(`## ${headingText}`);
  if (at < 0) throw new Error(`Heading "${headingText}" not found`);
  const start = md.indexOf("```text\n", at);
  const end = md.indexOf("\n```", start + 8);
  if (start < 0 || end < 0) throw new Error(`No fenced text block under "${headingText}"`);
  return md.slice(start + 8, end);
}

/** Tests/demo only: GEN_FIELD_HINTS table rows from prompts/05-section.md (copy them into a TS constant in the app). */
export function extractFieldHints(md: string): Record<string, string> {
  const out: Record<string, string> = {};
  const at = md.indexOf("## GEN_FIELD_HINTS");
  for (const line of md.slice(at).split("\n")) {
    const m = /^\| ([a-z_]+) \| (.+) \|$/.exec(line.trim());
    if (m && m[1] !== "key") out[m[1]] = m[2].trim();
  }
  return out;
}

/** Minimal view of doc-outlines.json (DOC-STYLE kit) that the guide needs. */
export interface DocOutlinesLike {
  docTypes: {
    srs: {
      sections: {
        key: string;
        title?: string | null;
        guidance?: string;
        depth?: Record<string, number[]>;
        children?: { key: string; title?: string; guidance?: string; depth?: Record<string, number[]> }[];
        moduleTemplate?: { key: string; title?: string; guidance?: string; depth?: Record<string, number[]> }[];
      }[];
    };
  };
}

/**
 * The per-section guide appended to the section writer's user turn: DOC-STYLE guidance and
 * depth (single source of truth shared with EXPORTS) + which response fields to fill.
 */
export function sectionGuide(key: string, outlines: DocOutlinesLike, hints: Record<string, string>): string {
  const fmtDepth = (d?: Record<string, number[]>) => (d ? Object.entries(d).map(([k, [lo, hi]]) => `${lo}-${hi} ${k}`).join(", ") : "");
  const lines: string[] = [];
  if (key === "module") {
    const fn = outlines.docTypes.srs.sections.find((x) => x.key === "functional");
    for (const m of fn?.moduleTemplate ?? []) {
      if (m.key === "module_heading" || m.key === "screens") continue;
      lines.push(`- ${m.title}: ${m.guidance ?? ""}${m.depth ? ` (${fmtDepth(m.depth)})` : ""}`);
    }
  } else {
    const sec = outlines.docTypes.srs.sections.find((x) => x.key === key);
    if (sec?.guidance) lines.push(`${sec.guidance}${sec.depth ? ` (${fmtDepth(sec.depth)})` : ""}`);
    for (const c of sec?.children ?? []) lines.push(`- ${c.title ?? c.key}: ${c.guidance ?? ""}${c.depth ? ` (${fmtDepth(c.depth)})` : ""}`);
  }
  if (hints[key]) lines.push(hints[key]);
  return lines.join("\n");
}

/** Fill {{name}} placeholders (simple ones only; the .md templates' conditionals are written as code). */
export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{{${k}}}`));
}
