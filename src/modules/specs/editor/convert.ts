/**
 * Two-way mapping between the spec block model and the Tiptap document (SPEC-04).
 * CLIENT-SAFE and pure (no editor instance), so it is unit-tested directly.
 *
 * Top-level Tiptap nodes map 1:1 to blocks:
 *   heading / paragraph / bulletList / orderedList / table  → text-editable blocks
 *   specBlock (atom with `blockType` + `data` attrs)          → every structured block
 * Every top-level node carries `blockId` (UniqueID extension) and `visibility`.
 */
import type { JSONContent } from "@tiptap/react";
import { newId } from "@/platform/ids";
import { INLINE_MARKS, normalizeParents, type Block, type BlockType, type Inline, type InlineMark } from "../model/blocks";

export const ATOM_TYPES = [
  "callout",
  "requirement",
  "user_story",
  "nfr",
  "glossary_term",
  "assumption",
  "risk",
  "open_question",
  "image",
  "diagram",
  "pricing_ref",
  "page_break",
] as const satisfies readonly BlockType[];
export type AtomType = (typeof ATOM_TYPES)[number];

export function isAtomType(t: string): t is AtomType {
  return (ATOM_TYPES as readonly string[]).includes(t);
}

// ---------------------------------------------------------------- inline

function inlineToNodes(content: readonly Inline[]): JSONContent[] {
  return content
    .filter((c) => c.text.length > 0)
    .map((c) => {
      const marks: JSONContent["marks"] = (c.marks ?? []).map((m) => ({ type: m }));
      if (c.href) marks.push({ type: "link", attrs: { href: c.href } });
      return marks.length ? { type: "text", text: c.text, marks } : { type: "text", text: c.text };
    });
}

const SAFE_HREF = /^(https?:\/\/|mailto:)/i;

function nodesToInline(nodes: readonly JSONContent[] | undefined): Inline[] {
  const out: Inline[] = [];
  for (const n of nodes ?? []) {
    if (n.type !== "text" || !n.text) continue;
    const marks = (n.marks ?? []).map((m) => m.type).filter((t): t is InlineMark => (INLINE_MARKS as readonly string[]).includes(t));
    const link = (n.marks ?? []).find((m) => m.type === "link");
    const href = typeof link?.attrs?.href === "string" && SAFE_HREF.test(link.attrs.href) ? (link.attrs.href as string) : undefined;
    const item: Inline = { text: n.text };
    if (marks.length) item.marks = [...new Set(marks)];
    if (href) item.href = href;
    // merge with previous run when formatting is identical
    const prev = out[out.length - 1];
    if (prev && JSON.stringify(prev.marks ?? []) === JSON.stringify(item.marks ?? []) && prev.href === item.href) prev.text += item.text;
    else out.push(item);
  }
  return out;
}

function textOf(node: JSONContent | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.text ?? "";
  return (node.content ?? []).map(textOf).join(node.type === "doc" ? "\n" : "");
}

// ---------------------------------------------------------------- blocks → doc

function common(b: Block) {
  return { blockId: b.id, visibility: b.visibility };
}

/** Data stored on an atom node: the block without its identity/placement fields. */
export function atomData(b: Block): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id, parentId, visibility, type, ...rest } = b;
  return rest;
}

export function blocksToDoc(blocks: readonly Block[]): JSONContent {
  const content: JSONContent[] = blocks.map((b) => {
    switch (b.type) {
      case "heading":
        return { type: "heading", attrs: { ...common(b), level: b.level, role: b.role, classification: b.classification }, content: b.text ? [{ type: "text", text: b.text }] : [] };
      case "paragraph":
        return { type: "paragraph", attrs: common(b), content: inlineToNodes(b.content) };
      case "list":
        return {
          type: b.style === "ordered" ? "orderedList" : "bulletList",
          attrs: common(b),
          content: (b.items.length ? b.items : [[]]).map((it) => ({ type: "listItem", content: [{ type: "paragraph", content: inlineToNodes(it) }] })),
        };
      case "table": {
        const rows = b.rows.length ? b.rows : [["", ""]];
        const width = Math.max(1, ...rows.map((r) => r.length));
        return {
          type: "table",
          attrs: { ...common(b), caption: b.caption },
          content: rows.map((r, ri) => ({
            type: "tableRow",
            content: Array.from({ length: width }, (_, ci) => ({
              type: b.headerRow && ri === 0 ? "tableHeader" : "tableCell",
              content: [{ type: "paragraph", content: r[ci] ? [{ type: "text", text: r[ci] }] : [] }],
            })),
          })),
        };
      }
      default:
        return { type: "specBlock", attrs: { ...common(b), blockType: b.type, data: atomData(b) } };
    }
  });
  return { type: "doc", content: content.length ? content : [{ type: "paragraph", attrs: { blockId: newId(), visibility: "all" }, content: [] }] };
}

// ---------------------------------------------------------------- doc → blocks

/**
 * Convert the editor document back to blocks. Missing ids get fresh ones, duplicate
 * block / acceptance-criterion ids (copy-paste) are re-minted, nested list items are
 * flattened, and an empty trailing paragraph is dropped. Output is NOT yet validated:
 * run it through `specBodySchema` (the server always does).
 */
export function docToBlocks(doc: JSONContent): Block[] {
  const seen = new Set<string>();
  const acSeen = new Set<string>();
  const out: Block[] = [];
  const idFor = (raw: unknown) => {
    let id = typeof raw === "string" && raw.length >= 8 ? raw : newId();
    if (seen.has(id)) id = newId();
    seen.add(id);
    return id;
  };
  const nodes = doc.content ?? [];
  nodes.forEach((n) => {
    const attrs = n.attrs ?? {};
    const vis = attrs.visibility === "internal" ? "internal" : "all";
    switch (n.type) {
      case "heading": {
        const level = [1, 2, 3].includes(Number(attrs.level)) ? (Number(attrs.level) as 1 | 2 | 3) : 1;
        out.push({
          id: idFor(attrs.blockId),
          parentId: null,
          visibility: vis,
          type: "heading",
          level,
          text: textOf(n).trim(),
          role: (attrs.role as never) ?? "none",
          classification: (attrs.classification as never) ?? null,
        } as Block);
        return;
      }
      case "paragraph": {
        const content = nodesToInline(n.content);
        if (content.length === 0) return; // empty lines are editor spacing, not content
        out.push({ id: idFor(attrs.blockId), parentId: null, visibility: vis, type: "paragraph", content });
        return;
      }
      case "bulletList":
      case "orderedList": {
        const items: Inline[][] = [];
        const walk = (list: JSONContent, depth: number) => {
          for (const li of list.content ?? []) {
            for (const child of li.content ?? []) {
              if (child.type === "paragraph") {
                const inline = nodesToInline(child.content);
                items.push(depth > 0 && inline.length ? [{ text: "– " }, ...inline] : inline);
              } else if (child.type === "bulletList" || child.type === "orderedList") walk(child, depth + 1);
            }
          }
        };
        walk(n, 0);
        out.push({ id: idFor(attrs.blockId), parentId: null, visibility: vis, type: "list", style: n.type === "orderedList" ? "ordered" : "bullet", items: items.filter((i) => i.length > 0) });
        return;
      }
      case "table": {
        const rows = (n.content ?? []).map((r) => (r.content ?? []).map((c) => textOf(c).replace(/\s+/g, " ").trim()));
        const headerRow = (n.content?.[0]?.content ?? []).some((c) => c.type === "tableHeader");
        out.push({ id: idFor(attrs.blockId), parentId: null, visibility: vis, type: "table", caption: typeof attrs.caption === "string" ? attrs.caption : "", headerRow, rows });
        return;
      }
      case "specBlock": {
        const type = String(attrs.blockType);
        if (!isAtomType(type)) return;
        const data = { ...(attrs.data as Record<string, unknown>) };
        if (type === "user_story" && Array.isArray(data.acceptanceCriteria)) {
          data.acceptanceCriteria = (data.acceptanceCriteria as { id?: string }[]).map((ac) => {
            let id = typeof ac.id === "string" && ac.id.length >= 8 ? ac.id : newId();
            if (acSeen.has(id)) id = newId();
            acSeen.add(id);
            return { ...ac, id };
          });
        }
        out.push({ ...data, id: idFor(attrs.blockId), parentId: null, visibility: vis, type } as Block);
        return;
      }
      default:
        return;
    }
  });
  return normalizeParents(out);
}
