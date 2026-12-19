/**
 * Note documents (ME-03): the editor's JSON (Tiptap/ProseMirror) and its plain text. CLIENT-SAFE.
 * The server keeps only the node and mark types the note editor makes (headings, lists, checkboxes,
 * links, code), drops anything else, and allows links to web pages and email addresses only.
 */
export interface DocNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
}

const NODES = new Set(["doc", "paragraph", "heading", "bulletList", "orderedList", "listItem", "taskList", "taskItem", "codeBlock", "blockquote", "hardBreak", "horizontalRule", "text"]);
const MARKS = new Set(["bold", "italic", "strike", "code", "link", "underline"]);
const BLOCKS = new Set(["paragraph", "heading", "codeBlock", "blockquote", "listItem", "taskItem"]);
const MAX_DEPTH = 12;

export const EMPTY_DOC: DocNode = { type: "doc", content: [] };

function safeHref(href: unknown): string | null {
  if (typeof href !== "string") return null;
  const h = href.trim();
  return /^(https?:\/\/|mailto:)/i.test(h) && h.length <= 2000 ? h : null;
}

/** Keep only known nodes, marks and attributes. */
export function sanitizeDoc(input: unknown, depth = 0): DocNode {
  const node = (input ?? {}) as DocNode;
  if (depth === 0 && node.type !== "doc") return EMPTY_DOC;
  const clean = (n: DocNode, d: number): DocNode | null => {
    if (!n || typeof n !== "object" || !NODES.has(n.type) || d > MAX_DEPTH) return null;
    if (n.type === "text") {
      if (typeof n.text !== "string" || n.text.length === 0) return null;
      const marks = (n.marks ?? [])
        .filter((m) => m && MARKS.has(m.type))
        .map((m) => (m.type === "link" ? { type: "link", attrs: { href: safeHref(m.attrs?.href) } } : { type: m.type }))
        .filter((m) => m.type !== "link" || (m.attrs as { href: string | null }).href);
      return marks.length ? { type: "text", text: n.text, marks } : { type: "text", text: n.text };
    }
    const out: DocNode = { type: n.type };
    if (n.type === "heading") out.attrs = { level: [1, 2, 3].includes(Number(n.attrs?.level)) ? Number(n.attrs?.level) : 2 };
    if (n.type === "taskItem") out.attrs = { checked: n.attrs?.checked === true };
    if (n.type === "orderedList") out.attrs = { start: Number.isInteger(n.attrs?.start) ? n.attrs?.start : 1 };
    if (n.type === "codeBlock") out.attrs = { language: null };
    if (Array.isArray(n.content)) {
      const kids = n.content.map((c) => clean(c, d + 1)).filter((c): c is DocNode => c !== null);
      if (kids.length) out.content = kids;
    }
    return out;
  };
  return clean(node, depth) ?? EMPTY_DOC;
}

/** Plain text of a document: one line per block, checkboxes as "[x]"/"[ ]". */
export function docToText(doc: DocNode | null | undefined): string {
  const lines: string[] = [];
  const walk = (n: DocNode, prefix: string) => {
    if (n.type === "text") return;
    if (BLOCKS.has(n.type) && n.type !== "listItem" && n.type !== "taskItem") {
      const text = inline(n);
      if (text) lines.push(prefix + text);
      return;
    }
    if (n.type === "taskItem") {
      const [first, ...rest] = n.content ?? [];
      lines.push(`${prefix}${n.attrs?.checked ? "[x]" : "[ ]"} ${first ? inline(first) : ""}`.trimEnd());
      rest.forEach((c) => walk(c, `${prefix}  `));
      return;
    }
    if (n.type === "listItem") {
      const [first, ...rest] = n.content ?? [];
      lines.push(`${prefix}• ${first ? inline(first) : ""}`.trimEnd());
      rest.forEach((c) => walk(c, `${prefix}  `));
      return;
    }
    (n.content ?? []).forEach((c) => walk(c, prefix));
  };
  const inline = (n: DocNode): string => {
    if (n.type === "text") return n.text ?? "";
    if (n.type === "hardBreak") return " ";
    return (n.content ?? []).map(inline).join("");
  };
  if (doc) walk(doc, "");
  return lines.join("\n");
}

/** A document from plain text (quick capture, extension): one paragraph per line. */
export function textToDoc(text: string, link?: { href: string; label: string } | null): DocNode {
  const content: DocNode[] = text
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .map((l) => (l ? { type: "paragraph", content: [{ type: "text", text: l }] } : { type: "paragraph" }));
  const href = link ? safeHref(link.href) : null;
  if (href) content.push({ type: "paragraph", content: [{ type: "text", text: link!.label || href, marks: [{ type: "link", attrs: { href } }] }] });
  return { type: "doc", content: content.filter((c, i, all) => c.content || (i > 0 && i < all.length - 1)) };
}

/** First words of the text, for previews. */
export function excerpt(text: string, max = 160): string {
  const lines = text
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  return lines.length > max ? `${lines.slice(0, max - 1).trimEnd()}…` : lines;
}
