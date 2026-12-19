/**
 * Public web reader (DOC-05, DOC-STYLE B1/B5/D2/D9, BUILD-CONTRACT §11): register labels numbered
 * document-wide like the PDF and DOCX, callout labels from the block's own bold run, the fixed Blueprint
 * disclaimer style, and the print stylesheet's page size coming from the pinned brand kit.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DocBody, registerLabels } from "@/modules/share/components/doc-reader";
import { sharePrintCss } from "@/modules/share/components/print-css";
import { FIXED_TEXT } from "@/modules/generation/model/assemble";
import type { Block } from "@/modules/specs/model/blocks";

let n = 0;
const id = () => `b${String(++n).padStart(7, "0")}`;
const base = () => ({ id: id(), parentId: null, visibility: "all" as const });
const asm = (text: string): Block => ({ ...base(), type: "assumption", text, owner: "", validateBy: "", acknowledged: true });
const risk = (text: string): Block => ({ ...base(), type: "risk", text, likelihood: "medium", impact: "high", mitigation: "", owner: "" });
const oq = (text: string): Block => ({ ...base(), type: "open_question", text, area: "", owner: "", blocking: false, status: "open", answer: "", whyItMatters: "" });
const para = (text: string): Block => ({ ...base(), type: "paragraph", content: [{ text }] });
const callout = (tone: "note" | "info" | "warning" | "decision", content: { text: string; marks?: ("bold" | "italic")[] }[]): Block => ({ ...base(), type: "callout", tone, content });

const html = (blocks: Block[]) => renderToStaticMarkup(<DocBody blocks={blocks} imageUrl={(f) => `/img/${f}`} />);

describe("share reader registers", () => {
  it("numbers ASM/RSK/OQ rows document-wide, in document order, across separate runs", () => {
    const blocks = [asm("First"), asm("Second"), para("Between the runs."), asm("Third"), risk("R one"), oq("Q one"), para("x"), oq("Q two")];
    const labels = registerLabels(blocks);
    expect([...labels.values()]).toEqual(["ASM-001", "ASM-002", "ASM-003", "RSK-001", "OQ-001", "OQ-002"]);
    const out = html(blocks);
    for (const l of ["ASM-001", "ASM-002", "ASM-003", "RSK-001", "OQ-001", "OQ-002"]) expect(out).toContain(`>${l}<`);
    expect(out).not.toMatch(/>A1<|>R1<|>Q1</);
  });
});

describe("share reader callouts", () => {
  it("uses the block's leading bold run as the label", () => {
    const out = html([callout("decision", [{ text: "Decision OQ-007.", marks: ["bold"] }, { text: " Orders sync every five minutes." }])]);
    expect(out).toContain("Decision OQ-007.");
    expect(out).not.toContain("Decision.<");
    expect(out.match(/Decision OQ-007\./g)).toHaveLength(1);
  });

  it("falls back to the tone label when there is no bold run", () => {
    expect(html([callout("info", [{ text: "Uses the vendor's REST API." }])])).toContain("Implementation note.");
    expect(html([callout("warning", [{ text: "Card data never touches our servers." }])])).toMatch(/text-signal-text[^>]*>Warning\./);
  });

  it("renders the fixed Blueprint disclaimer quietly, with no label", () => {
    const out = html([callout("note", [{ text: FIXED_TEXT.blueprintDisclaimer }])]);
    expect(out).toContain(FIXED_TEXT.blueprintDisclaimer);
    expect(out).not.toContain("Note.");
    expect(out).toContain("text-muted-foreground");
  });
});

describe("share page print stylesheet", () => {
  it("prints on US Letter by default and on A4 only when the pinned kit says so", () => {
    expect(sharePrintCss("letter")).toContain("@page { size: Letter;");
    expect(sharePrintCss("a4")).toContain("@page { size: A4;");
  });

  it("hides the reader chrome and forces dark text on white, with nothing escaping-sensitive in the CSS", () => {
    const css = sharePrintCss("letter");
    expect(css).toMatch(/^@media print \{/);
    expect(css).toContain("[data-print=hide] { display: none !important; }");
    expect(css).toContain("color: #241E1A !important");
    expect(css).not.toMatch(/["'&<>]/);
  });
});
