import { deriveDocCode } from "@/modules/specs/model/keys";
import type { Block } from "@/modules/specs/model/blocks";
import { HOUSE_OUTLINE } from "../model/schemas";

/** module heading id → code: the generation mapping where known, else derived from the heading text. */
export function moduleCodesFor(blocks: readonly Block[], known: Readonly<Record<string, string>>): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const b of blocks) {
    if (b.type !== "heading" || b.role !== "module") continue;
    let code = known[b.id] ?? deriveDocCode(b.text).slice(0, 6);
    let n = 2;
    while (taken.has(code)) code = `${code.slice(0, 5)}${n++}`;
    taken.add(code);
    out.set(b.id, code);
  }
  return out;
}

export function sectionKeyFor(heading: Extract<Block, { type: "heading" }>, moduleCodes: ReadonlyMap<string, string>): string {
  if (heading.role === "module") return `module:${moduleCodes.get(heading.id) ?? deriveDocCode(heading.text)}`;
  const house = HOUSE_OUTLINE.find((h) => h.title.toLowerCase() === heading.text.toLowerCase());
  return house?.key ?? heading.text.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 40);
}

