import "server-only";
import type { KitSnapshot } from "@/modules/brandkit/service";
import type { KitSummary } from "./model";

/** The printable values of a pinned kit version (no image bytes). */
export function kitSummaryOf(kit: KitSnapshot): KitSummary {
  const r = kit.row;
  return {
    kitId: r.id,
    version: r.version,
    companyName: r.companyName,
    legalEntityName: r.legalEntityName,
    website: r.website,
    email: r.email,
    phone: r.phone,
    location: r.location,
    signatoryName: r.signatoryName,
    signatoryTitle: r.signatoryTitle,
    footerNote: r.footerNote,
    pageSize: r.pageSize,
    timeZone: r.timeZone,
    legalTitle: r.legalTitle,
    legal: r.legalSections,
  };
}
