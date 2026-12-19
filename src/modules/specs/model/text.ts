/**
 * Plain-text projections of blocks (CLIENT-SAFE, pure). Used by the diff (word-level
 * comparison inside modified blocks), search, comment anchoring (text hash) and the
 * `toPlainText` export that will feed AI context. Exhaustive over block types: adding a
 * block type is a compile error here until it is handled.
 */
import { CLASSIFICATION_LABEL, PRIORITY_LABEL, PROVENANCE_LABEL, inlineToText, type Block } from "./blocks";

function assertNever(x: never): never {
  throw new Error(`Unhandled block type: ${JSON.stringify(x)}`);
}

/** The human-meaningful text of a block, one logical line per field. */
export function blockText(b: Block): string {
  switch (b.type) {
    case "heading":
      return b.text;
    case "paragraph":
      return inlineToText(b.content);
    case "callout":
      return inlineToText(b.content);
    case "list":
      return b.items.map((i) => inlineToText(i)).join("\n");
    case "table":
      return [b.caption, ...b.rows.map((r) => r.join(" | "))].filter(Boolean).join("\n");
    case "requirement":
      return [b.title, b.statement, b.rationale].filter(Boolean).join("\n");
    case "user_story":
      return [
        b.title,
        `As a ${b.asA}, I want ${b.iWant}, so that ${b.soThat}.`,
        ...b.acceptanceCriteria.map((ac) => `Given ${ac.given} When ${ac.when} Then ${ac.then}`),
      ].join("\n");
    case "nfr":
      return [b.title, b.statement, `Metric: ${b.metric}`, `Threshold: ${b.threshold}`, `Condition: ${b.condition}`, `Method: ${b.method}`].join("\n");
    case "glossary_term":
      return `${b.term}: ${b.definition}`;
    case "assumption":
      return b.text;
    case "risk":
      return [b.text, b.mitigation ? `Mitigation: ${b.mitigation}` : ""].filter(Boolean).join("\n");
    case "open_question":
      return [b.text, b.answer ? `Answer: ${b.answer}` : ""].filter(Boolean).join("\n");
    case "image":
      return [b.alt, b.caption].filter(Boolean).join("\n");
    case "diagram":
      return [b.caption, b.source].filter(Boolean).join("\n");
    case "pricing_ref":
      return "";
    case "page_break":
      return "";
    default:
      return assertNever(b);
  }
}

/** Markdown-ish plain text for a whole block (with keys, labels and provenance). */
export function blockToPlainText(b: Block): string {
  switch (b.type) {
    case "heading":
      return `${"#".repeat(b.level)} ${b.text}${b.classification ? ` [${CLASSIFICATION_LABEL[b.classification]}]` : ""}`;
    case "paragraph":
      return inlineToText(b.content);
    case "callout":
      return `> ${b.tone.toUpperCase()}: ${inlineToText(b.content)}`;
    case "list":
      return b.items.map((it, i) => `${b.style === "ordered" ? `${i + 1}.` : "-"} ${inlineToText(it)}`).join("\n");
    case "table":
      return [b.caption ? `Table: ${b.caption}` : "", ...b.rows.map((r) => `| ${r.join(" | ")} |`)].filter(Boolean).join("\n");
    case "requirement":
    case "user_story":
    case "nfr": {
      const head = `${b.reqKey ?? "(unassigned)"} ${b.title} [${PRIORITY_LABEL[b.priority]}${b.status === "withdrawn" ? ", withdrawn" : ""}${
        b.classification ? `, ${CLASSIFICATION_LABEL[b.classification]}` : ""
      }; ${PROVENANCE_LABEL[b.provenance.kind]}]`;
      const prov = b.provenance.kind === "client_stated" ? `\n  Source (${b.provenance.sourceRef}): "${b.provenance.quote}"` : "";
      if (b.type === "requirement") return `${head}\n  ${b.statement}${b.rationale ? `\n  Rationale: ${b.rationale}` : ""}${prov}`;
      if (b.type === "user_story")
        return `${head}\n  As a ${b.asA}, I want ${b.iWant}, so that ${b.soThat}.${b.acceptanceCriteria
          .map((ac, i) => `\n  AC${i + 1} (${ac.kind}): Given ${ac.given}; When ${ac.when}; Then ${ac.then}`)
          .join("")}${prov}`;
      return `${head}\n  ${b.statement}\n  Metric: ${b.metric}; Threshold: ${b.threshold}; Condition: ${b.condition}; Method: ${b.method}${prov}`;
    }
    case "glossary_term":
      return `${b.term}: ${b.definition}`;
    case "assumption":
      return `Assumption: ${b.text}${b.owner ? ` (owner: ${b.owner})` : ""}${b.acknowledged ? " [acknowledged]" : ""}`;
    case "risk":
      return `Risk (${b.likelihood} likelihood, ${b.impact} impact): ${b.text}${b.mitigation ? `\n  Mitigation: ${b.mitigation}` : ""}`;
    case "open_question":
      return `Open question${b.blocking ? " (blocking)" : ""} [${b.status}]: ${b.text}${b.answer ? `\n  Answer: ${b.answer}` : ""}`;
    case "image":
      return `[Image: ${b.alt || b.caption || "untitled"}]`;
    case "diagram":
      return `Diagram${b.caption ? `: ${b.caption}` : ""}\n\`\`\`mermaid\n${b.source}\n\`\`\``;
    case "pricing_ref":
      return "";
    case "page_break":
      return "";
    default:
      return assertNever(b);
  }
}

/** Normalize text for hashing/comparison: unicode NFC, smart quotes → straight, collapse whitespace. */
export function normalizeText(s: string): string {
  return s
    .normalize("NFC")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/ /g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/** Small deterministic 32-bit FNV-1a hash (client-safe) for comment "outdated" detection. */
export function textFingerprint(s: string): string {
  let h = 0x811c9dc5;
  const n = normalizeText(s);
  for (let i = 0; i < n.length; i++) {
    h ^= n.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
