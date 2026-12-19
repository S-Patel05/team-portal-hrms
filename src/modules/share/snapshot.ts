/**
 * The frozen document a share link serves (client-safe types). Written once at link
 * creation from the CLIENT audience view of an immutable version; never recomputed.
 */
import type { Block } from "@/modules/specs/model/blocks";
import type { CommercialSection, ExportDocMeta, KitSummary } from "@/modules/exports/model";

export interface ShareSnapshot {
  schema: 1;
  meta: ExportDocMeta;
  /** Client audience view: no internal blocks, no pricing_ref placeholders. */
  blocks: Block[];
  kit: KitSummary;
  /** Present ONLY for `client_priced` links (pricing.share_external, audited). */
  commercial: CommercialSection | null;
  frozenAt: string;
}

/**
 * Wording the client accepts. Bump `ACK_STATEMENT_VERSION` whenever the text changes: the statement and its
 * version are stored with every acknowledgement, so old records keep the words their signer saw.
 *
 * v2 (2026-11-24): the wording depends on the document kind. A Build Blueprint is a written recommendation (its
 * own disclaimer says so) and a proposal sets out options, so neither may have the client confirm that it
 * "describes what I expect to be delivered"; only a specification does.
 *
 * v3 (2026-11-24, Brief vs Proposal): a requirements Brief is acknowledged like a specification (it describes what
 * will be delivered); a single-version proposal describes one scope, not options.
 */
export const ACK_STATEMENT_VERSION = 3;

export function acknowledgementStatement(meta: Pick<ExportDocMeta, "title" | "documentNumber" | "versionLabel" | "contentHash"> & Partial<Pick<ExportDocMeta, "kind" | "proposal">>, companyName: string): string {
  const read = `I confirm that I have read ${meta.documentNumber} "${meta.title}", version ${meta.versionLabel} (content hash ${meta.contentHash}), as shared by ${companyName}`;
  const tail = "This is an acknowledgement record, not a contract signature.";
  switch (meta.kind) {
    case "blueprint":
      return `${read}, and I understand that it is a written recommendation, not a specification, prototype or quote. ${tail}`;
    case "proposal":
      if (meta.proposal?.docKind === "brief") return `${read}, and that it describes what I expect to be delivered. ${tail}`;
      if ((meta.proposal?.options.length ?? 0) === 1) return `${read}, and the scope it describes. Accepting it happens when the proposal is signed. ${tail}`;
      return `${read}, and the options it describes. Choosing an option happens when the proposal is signed. ${tail}`;
    default:
      return `${read}, and that it describes what I expect to be delivered. ${tail}`;
  }
}
