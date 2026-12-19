/**
 * Starting outlines for new documents. The house outline mirrors the company's spec structure
 * (SPEC-01) so manual authoring and AI generation (GENERATION agent) share one shape.
 */
import { newId } from "@/platform/ids";
import { normalizeParents, type Block, type HeadingRole } from "./blocks";

function h(text: string, level: 1 | 2 | 3 = 1, role: HeadingRole = "none"): Block {
  return { id: newId(), parentId: null, visibility: "all", type: "heading", level, text, role, classification: null };
}
function p(text: string): Block {
  return { id: newId(), parentId: null, visibility: "all", type: "paragraph", content: text ? [{ text }] : [] };
}

export const TEMPLATES = {
  blank: { label: "Blank document", description: "Start from an empty page." },
  house: { label: "The portal house outline", description: "Sections for scope, modules, stories, NFRs, assumptions, risks and sign-off." },
} as const;
export type TemplateId = keyof typeof TEMPLATES;

export function templateBlocks(template: TemplateId, title: string): Block[] {
  if (template === "blank") return normalizeParents([h(title || "Introduction"), p("")]);
  return normalizeParents([
    // No "Document control" or "Commercial terms" sections: the export frame prints document control, and
    // commercial content lives only in the pricing module's own section of a priced proposal copy.
    h("Executive summary"),
    p("Purpose of this document, who it is for, and how changes are controlled after baseline."),
    h("Goals and success measures"),
    p(""),
    h("Scope", 1, "scope"),
    p(""),
    h("Out of scope", 1, "out_of_scope"),
    { id: newId(), parentId: null, visibility: "all", type: "list", style: "bullet", items: [] },
    h("Glossary", 1, "glossary"),
    h("Stakeholders and personas"),
    p(""),
    h("System overview"),
    p(""),
    h("Modules"),
    p("One section per module, marked Keep, Connect, Automate or Build."),
    h("Non-functional requirements", 1, "nfr"),
    h("Assumptions, constraints and dependencies", 1, "assumptions"),
    h("Risks", 1, "risks"),
    h("Open questions", 1, "open_questions"),
    h("Milestones and timeline"),
    p(""),
    h("Change control"),
    p("After baseline, every change is raised as a change request recording what changed, why, who asked for it, and its impact on scope and timeline. Approval produces a new baseline."),
    h("Acceptance and sign-off"),
    p(""),
  ]);
}
