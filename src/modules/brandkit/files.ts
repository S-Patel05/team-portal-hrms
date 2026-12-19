import type { FileAccessPolicy } from "@/platform/storage/types";

/**
 * Brand-kit asset policies (owner id = kit id). Logos and letterheads are brand material
 * any exporter may preview; the authorized signature and the e-stamp/seal can be misused,
 * so only kit managers can download them and every download is audited. Exports embed
 * them server-side (worker) without minting URLs.
 */
export const BRANDKIT_ASSET_KINDS = {
  logo: "brandkit.logo",
  letterhead: "brandkit.letterhead",
  seal: "brandkit.seal",
  signature: "brandkit.signature",
} as const;

export const fileAccessPolicies: FileAccessPolicy[] = [
  {
    ownerKind: BRANDKIT_ASSET_KINDS.logo,
    allowInline: true,
    canRead: (actor) => actor.permissions.has("brandkit.manage") || actor.permissions.has("exports.create"),
  },
  {
    ownerKind: BRANDKIT_ASSET_KINDS.letterhead,
    allowInline: true,
    canRead: (actor) => actor.permissions.has("brandkit.manage") || actor.permissions.has("exports.create"),
  },
  {
    ownerKind: BRANDKIT_ASSET_KINDS.seal,
    allowInline: true,
    auditDownloads: true,
    canRead: (actor) => actor.permissions.has("brandkit.manage"),
  },
  {
    ownerKind: BRANDKIT_ASSET_KINDS.signature,
    allowInline: true,
    auditDownloads: true,
    canRead: (actor) => actor.permissions.has("brandkit.manage"),
  },
];
