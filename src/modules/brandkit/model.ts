/**
 * Client-safe brand-kit DTOs and input schemas (DOC-01). No server imports.
 */
import { z } from "zod";
import { DOCUMENT_TIME_ZONE_IDS } from "@/modules/exports/dates";

export const ASSET_SLOTS = ["logo", "letterhead", "seal", "signature"] as const;
export type AssetSlot = (typeof ASSET_SLOTS)[number];

export const ASSET_SLOT_INFO: Record<AssetSlot, { label: string; hint: string; required: boolean }> = {
  logo: { label: "Company logo", hint: "Horizontal logo for light paper. PNG or JPEG, at least 600 px wide, transparent background preferred.", required: true },
  letterhead: { label: "Letterhead", hint: "Optional header band printed above the document control page. PNG or JPEG, about 2400 × 300 px.", required: false },
  seal: { label: "E-stamp / seal", hint: "Printed beside your company's signature on baselined client copies only. Square PNG with transparency.", required: false },
  signature: { label: "Authorized signature", hint: "Printed above the signatory's name on baselined client copies only. PNG with transparency.", required: false },
};

export interface LegalSection {
  heading: string;
  paragraphs: string[];
}

export interface KitAssetDTO {
  slot: AssetSlot;
  fileId: string;
  filename: string;
  /** Inline preview (data URL) — only for actors allowed to see this asset. */
  previewDataUrl: string | null;
  sizeBytes: number;
}

export interface KitDTO {
  id: string;
  version: number;
  status: "draft" | "published";
  isActive: boolean;
  companyName: string;
  legalEntityName: string;
  website: string;
  email: string;
  phone: string;
  location: string;
  signatoryName: string;
  signatoryTitle: string;
  footerNote: string;
  /** Proposal "Why us" text (first line lead, then one point per line); empty = house default. */
  proposalWhyUs: string;
  /** Proposal "How we deliver" commitments, one per line; empty = house default. */
  proposalCommitments: string;
  pageSize: "letter" | "a4";
  /** Declared document time zone (IANA): dates on documents are calendar dates in this zone. */
  timeZone: string;
  legalTitle: string;
  legalSections: LegalSection[];
  legalReviewPending: boolean;
  changeNote: string;
  assets: Partial<Record<AssetSlot, KitAssetDTO>>;
  createdAt: string;
  createdByName: string;
  publishedAt: string | null;
  publishedByName: string | null;
  /** Exports and share links that pinned this version. */
  usage: { exports: number; shareLinks: number };
  /** Drafts only: advisory when the signatory is not the Owner (BUILD-CONTRACT §10). Never blocks publishing. */
  signatoryNote: string | null;
  /**
   * Who may issue final client copies carrying the signature image and seal (DOC-STYLE D10), by work name.
   * When `signedCopyIssuersDefault` is true the list is the default: the Owner only.
   */
  signedCopyIssuers: { id: string; name: string }[];
  signedCopyIssuersDefault: boolean;
}

export interface KitOverview {
  active: KitDTO | null;
  draft: KitDTO | null;
  history: KitDTO[];
  /** Missing required parts of the draft (empty = ready to publish). */
  draftProblems: string[];
}

const text = (max: number) => z.string().trim().max(max);

export const kitDetailsSchema = z.object({
  companyName: text(120).min(1, "Enter the company name."),
  legalEntityName: text(160).min(1, "Enter the legal entity named in the terms."),
  website: text(200),
  email: z.union([z.literal(""), z.string().trim().email("Enter a valid email address.")]),
  phone: text(60),
  location: text(160),
  signatoryName: text(120),
  signatoryTitle: text(120),
  footerNote: text(400),
  proposalWhyUs: text(3000).optional(),
  proposalCommitments: text(3000).optional(),
  pageSize: z.enum(["letter", "a4"]),
  timeZone: z.enum(DOCUMENT_TIME_ZONE_IDS),
});
export type KitDetailsInput = z.input<typeof kitDetailsSchema>;

export const legalSectionSchema = z.object({
  heading: text(200).min(1, "Every section needs a heading."),
  paragraphs: z.array(text(6000)).min(1).max(40),
});

export const kitSignersSchema = z.object({ employeeIds: z.array(z.string().uuid()).max(50) });
export type KitSignersInput = z.infer<typeof kitSignersSchema>;

export const kitLegalSchema = z.object({
  legalTitle: text(120).min(1),
  legalSections: z.array(legalSectionSchema).max(60),
  legalReviewPending: z.boolean(),
});
export type KitLegalInput = z.infer<typeof kitLegalSchema>;

/** Plain-text editing format for terms: "## Heading" lines start a section, blank lines split paragraphs. */
export function legalToText(sections: readonly LegalSection[]): string {
  return sections.map((s) => [`## ${s.heading}`, ...s.paragraphs].join("\n\n")).join("\n\n");
}

export function textToLegal(source: string): LegalSection[] {
  const out: LegalSection[] = [];
  let current: LegalSection | null = null;
  const blocks = source.replace(/\r\n/g, "\n").split(/\n\s*\n/);
  for (const raw of blocks) {
    const block = raw.trim();
    if (!block) continue;
    const lines = block.split("\n");
    if (lines[0].startsWith("## ")) {
      current = { heading: lines[0].slice(3).trim(), paragraphs: [] };
      out.push(current);
      const rest = lines.slice(1).join(" ").trim();
      if (rest) current.paragraphs.push(rest);
      continue;
    }
    if (!current) {
      current = { heading: "General", paragraphs: [] };
      out.push(current);
    }
    current.paragraphs.push(lines.join(" ").replace(/\s+/g, " ").trim());
  }
  return out.filter((s) => s.heading && s.paragraphs.length > 0);
}

/** Problems that block publishing a draft. */
export interface KitCompleteness {
  companyName: string;
  legalEntityName: string;
  signatoryName: string;
  signatoryTitle: string;
  legalSections: readonly LegalSection[];
  hasLogo: boolean;
}

export function kitProblems(k: KitCompleteness): string[] {
  const p: string[] = [];
  if (!k.companyName.trim()) p.push("Add the company name.");
  if (!k.legalEntityName.trim()) p.push("Confirm the legal entity named in the terms.");
  if (!k.hasLogo) p.push("Upload the company logo.");
  if (!k.signatoryName.trim() || !k.signatoryTitle.trim()) p.push("Name the authorized signatory and their title.");
  if (k.legalSections.length === 0) p.push("Add the terms and conditions.");
  return p;
}
