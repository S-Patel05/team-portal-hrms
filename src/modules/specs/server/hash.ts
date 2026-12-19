import { createHash } from "node:crypto";
import { canonicalJson } from "../model/canonical";
import type { SpecBody } from "../model/blocks";

/** sha256 (hex) of the canonical JSON of a spec body. */
export function contentHash(body: SpecBody | { blocks: readonly unknown[] }): string {
  return createHash("sha256").update(canonicalJson({ blocks: body.blocks })).digest("hex");
}
