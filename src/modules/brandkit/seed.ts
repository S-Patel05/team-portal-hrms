import { readFile } from "node:fs/promises";
import path from "node:path";
import { isNotNull, sql } from "drizzle-orm";
import type { SeedModule } from "@/platform/seed-types";
import type { LegalSection } from "./model";

/**
 * Module "brandkit" idempotent seed. Owner: EXPORTS.
 *
 * Drives the REAL setup flow (start draft → details → assets → terms → publish) as the HR &
 * Operations Administrator, twice: v1 is the first setup (logo, signature, terms from
 * example.com/terms-and-conditions); v2 adds the company seal and a governing-law
 * clarification, so the version history and per-export pinning are visible. Signature and
 * seal are clearly labelled SAMPLE assets, never a real signature. The terms are flagged
 * "review with counsel" (admin UI only; never printed).
 */
const SEED_DIR = path.join(process.cwd(), "src", "modules", "brandkit", "seed-assets");

export const SEED_TERMS: LegalSection[] = [
  {
    heading: "1. Services",
    paragraphs: [
      "Example Co provides custom software, CRM development, integrations, automation and AI services. Services may be delivered as software, subscription access, consulting, or a combination of these, as described in the specification and proposal the client accepts in writing.",
    ],
  },
  {
    heading: "2. Software and licence",
    paragraphs: [
      "Software and systems developed or provided by Example Co are licensed, not sold, unless the engagement agreement transfers ownership in writing. The client receives a limited, non-exclusive, non-transferable licence to use the services for its internal business operations.",
      "The client may not copy, resell or sublicense any part of the software, attempt to extract its source code except where the agreement grants it, or use the services in violation of applicable laws.",
    ],
  },
  {
    heading: "3. Intellectual property",
    paragraphs: [
      "Content, code, processes, templates and proprietary systems developed or delivered by Example Co remain Example Co's intellectual property unless the engagement agreement states otherwise. Example Co's trademarks and branding may not be used without written permission.",
    ],
  },
  {
    heading: "4. Client data and privacy",
    paragraphs: [
      "The client retains full ownership of its customer records, data and business information. The client grants Example Co a limited right to access, process and store this data solely to fulfil its obligations to the client.",
      "Example Co employs reasonable security practices. No system is immune from breach, and the client accepts this inherent risk.",
    ],
  },
  {
    heading: "5. Payment",
    paragraphs: [
      "Fees are due according to the pricing and billing terms agreed in writing at the time of contract. Failure to pay may result in suspension of the services. Fees are non-refundable unless otherwise agreed in writing.",
    ],
  },
  {
    heading: "6. Third-party services",
    paragraphs: [
      "Example Co may integrate with third-party platforms such as Google, QuickBooks or HubSpot. Example Co is not liable for the terms, performance or availability of third-party services, and the client is responsible for its compliance with their terms.",
    ],
  },
  {
    heading: "7. Termination",
    paragraphs: [
      "The client may cancel the services subject to any agreed minimum term or notice period. Example Co may suspend or terminate access for violation of these terms or misuse of the services. On termination all licences expire and any outstanding fees remain payable.",
    ],
  },
  {
    heading: "8. Disclaimer of warranties",
    paragraphs: [
      "Except for the acceptance criteria agreed in a signed specification, the services are provided as is and as available. Example Co does not guarantee specific business outcomes, uptime or uninterrupted access.",
    ],
  },
  {
    heading: "9. Limitation of liability",
    paragraphs: [
      "To the maximum extent permitted by law, Example Co is not liable for indirect, incidental or consequential damages. Example Co's total liability is limited as set out in the engagement agreement.",
    ],
  },
  {
    heading: "10. Indemnification",
    paragraphs: [
      "The client agrees to defend, indemnify and hold harmless Example Co from claims arising from the client's misuse of the services, violation of these terms, or infringement of third-party rights.",
    ],
  },
  {
    heading: "11. Governing law",
    paragraphs: [
      "These terms are governed by the laws of the State of New York, without regard to conflict of law principles. Any legal action shall be brought exclusively in the state or federal courts located in New York County, New York.",
    ],
  },
  {
    heading: "12. Changes to these terms",
    paragraphs: ["Example Co may update these terms. The version that applies to a document is the one printed in it, identified by the legal kit version in the footer."],
  },
  {
    heading: "13. Contact",
    paragraphs: ["Questions about these terms: info@example.com, Example Co, New York, NY."],
  },
];

export const seed: SeedModule = {
  name: "brandkit",
  async run(ctx) {
    const { brandKits } = await import("./schema");
    const existing = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(brandKits).where(isNotNull(brandKits.publishedAt));
    if ((existing[0]?.n ?? 0) > 0) {
      ctx.log("  brandkit: already set up");
      return;
    }
    const svc = await import("./service");
    const { loadActorForEmployee } = await import("@/platform/authz/load-actor");
    const adminId = ctx.employeeIdByCode.get("EMP-005"); // Nora Castillo (admin)
    if (!adminId) throw new Error("brandkit seed: EMP-005 missing");
    const admin = await loadActorForEmployee(adminId, { userId: null, sessionId: null });
    if (!admin) throw new Error("brandkit seed: cannot load admin actor");

    const [logo, signature, seal] = await Promise.all([
      readFile(path.join(SEED_DIR, "sample-logo.png")),
      readFile(path.join(SEED_DIR, "sample-signature.png")),
      readFile(path.join(SEED_DIR, "sample-seal.png")),
    ]);

    // v1: first setup. The draft starts prefilled: company name and legal entity from company
    // settings, the signatory from the Owner's work name and designation (§10). The admin
    // confirms them as they are (US Letter, the default for US clients).
    await svc.startDraft(admin);
    const { draft } = await svc.getKitOverview(admin);
    if (!draft) throw new Error("brandkit seed: the draft did not start");
    await svc.updateDraftDetails(admin, {
      companyName: draft.companyName,
      legalEntityName: draft.legalEntityName,
      website: draft.website,
      email: draft.email,
      phone: draft.phone,
      location: draft.location,
      signatoryName: draft.signatoryName,
      signatoryTitle: draft.signatoryTitle,
      footerNote: draft.footerNote,
      pageSize: "letter",
      timeZone: "America/New_York",
    });
    await svc.uploadDraftAsset(admin, "logo", { filename: "sample-logo.png", body: logo });
    await svc.uploadDraftAsset(admin, "signature", { filename: "sample-signature.png", body: signature });
    await svc.updateDraftLegal(admin, {
      legalTitle: "Terms and conditions",
      legalSections: SEED_TERMS.map((s) => (s.heading.startsWith("11.") ? { ...s, paragraphs: ["These terms are governed by the laws of the State of New York."] } : s)),
      legalReviewPending: true,
    });
    await svc.publishDraft(admin, { changeNote: "" });

    // v2: seal added, governing-law clause completed
    await svc.startDraft(admin);
    await svc.uploadDraftAsset(admin, "seal", { filename: "sample-seal.png", body: seal });
    await svc.updateDraftLegal(admin, { legalTitle: "Terms and conditions", legalSections: SEED_TERMS, legalReviewPending: true });
    await svc.publishDraft(admin, { changeNote: "Added the company seal; completed the governing-law clause (venue: New York County)." });
    ctx.log("  brandkit: published kit v1 and v2 (sample signature and seal)");
  },
};
