/**
 * Module "brandkit" — owner: EXPORTS. The brand and legal kit (DOC-01).
 *
 * One row per kit VERSION. A version is a draft until it is published; publishing sets
 * `published_at` and from then on the row can never change (DB trigger, triggers.ts).
 * The active kit is simply the highest published version. Exports and share links pin
 * the kit version they used, so a re-export of a signed baseline always carries the
 * T&Cs that were in force when it was signed (PITFALLS G5).
 *
 * Image assets (logo, letterhead, e-stamp/seal, signature) are private files (owner kind
 * `brandkit_asset`); terms are stored as structured text so PDF and DOCX render the same
 * words verbatim. RELATIVE imports only (drizzle-kit).
 */
import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz, updatedAt } from "../../platform/db/columns";
import { files } from "../../platform/storage/schema";
import { employees } from "../org/schema";

export interface LegalSectionJson {
  heading: string;
  paragraphs: string[];
}

export const brandKits = pgTable(
  "brand_kits",
  {
    id: pk(),
    /** 1, 2, 3 … allocated at creation; never reused. */
    version: integer("version").notNull(),
    /** Display name of the company on documents ("Example Co"). */
    companyName: text("company_name").notNull(),
    /** Legal entity named in the terms (must be confirmed by the admin). */
    legalEntityName: text("legal_entity_name").notNull(),
    website: text("website").notNull().default(""),
    email: text("email").notNull().default(""),
    phone: text("phone").notNull().default(""),
    location: text("location").notNull().default(""),
    /** Authorized signatory printed in the signature block. */
    signatoryName: text("signatory_name").notNull().default(""),
    signatoryTitle: text("signatory_title").notNull().default(""),
    /**
     * Who may issue final client copies that carry the signature image and the seal (DOC-STYLE D10: "the
     * exporting actor is allowed by brand-kit policy"). Empty = the Owner only, the default authorized
     * signatory (BUILD-CONTRACT §10). Only the Owner changes it. Pinned with the version like everything else.
     */
    signedCopyIssuerIds: uuid("signed_copy_issuer_ids").array().notNull().default(sql`'{}'::uuid[]`),
    /** Line printed in the document footer / letterhead foot. */
    footerNote: text("footer_note").notNull().default(""),
    /**
     * The proposal's "Why us" section, in the company's own words: the first line is the lead
     * paragraph, each further line a point. Empty = neutral house text (proposals/document.ts).
     */
    proposalWhyUs: text("proposal_why_us").notNull().default(""),
    /** The proposal's "How we deliver" commitments, one per line. Empty = neutral house text. */
    proposalCommitments: text("proposal_commitments").notNull().default(""),
    /** Default paper size for exports ("letter" for US clients, "a4" otherwise). */
    pageSize: text("page_size").$type<"letter" | "a4">().notNull().default("letter"),
    /**
     * The documents' declared time zone (IANA). Instants printed as dates (issued, baselined, revision
     * rows) are converted to calendar dates in this zone, so a date never shifts with the server's zone.
     */
    timeZone: text("time_zone").notNull().default("America/New_York"),
    legalTitle: text("legal_title").notNull().default("Terms and conditions"),
    legalSections: jsonb("legal_sections").$type<LegalSectionJson[]>().notNull().default(sql`'[]'::jsonb`),
    /** Admin-only flag: terms still need review by counsel. Never printed on exports. */
    legalReviewPending: boolean("legal_review_pending").notNull().default(true),
    logoFileId: uuid("logo_file_id").references(() => files.id),
    letterheadFileId: uuid("letterhead_file_id").references(() => files.id),
    sealFileId: uuid("seal_file_id").references(() => files.id),
    signatureFileId: uuid("signature_file_id").references(() => files.id),
    /** What changed in this version (shown in the version history). */
    changeNote: text("change_note").notNull().default(""),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => employees.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    publishedAt: tstz("published_at"),
    publishedBy: uuid("published_by").references(() => employees.id),
  },
  (t) => [
    uniqueIndex("brand_kits_version_uq").on(t.version),
    index("brand_kits_published_idx").on(t.publishedAt),
  ],
);

export type BrandKitRow = typeof brandKits.$inferSelect;
