/**
 * People names (BUILD-CONTRACT §9). CLIENT-SAFE, pure.
 *
 * Every employee has a LEGAL name (`firstName` + `lastName` columns, exactly as on their
 * CNIC/passport) and an optional WORK name (`workName`: a pseudonym or preferred name such
 * as "Ravi M"). `displayName` is derived — the work name when set, else the legal full name —
 * and is what the portal, notifications, email display names, specs, proposals, exports,
 * share links, demos and AI context show.
 *
 * The legal name is for payroll and HR records only (salary slips, payroll runs,
 * disbursements, remittance evidence, bank/payout details, contracts, HR letters). Reading
 * it is gated server-side: see `legal-name.ts` (`legalName(employee, actor)`).
 */

export interface NameParts {
  firstName: string;
  lastName: string;
  workName?: string | null;
  displayName?: string | null;
}

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** "Rohan Mehta": the legal full name (no visibility check; callers must be authorized). */
export function legalFullName(p: Pick<NameParts, "firstName" | "lastName">): string {
  return clean(`${clean(p.firstName)} ${clean(p.lastName)}`);
}

/** The value `employees.display_name` must hold: work name if set, else the legal full name. */
export function deriveDisplayName(p: Pick<NameParts, "firstName" | "lastName" | "workName">): string {
  return clean(p.workName) || legalFullName(p);
}

/** The work name to show anywhere outside payroll/HR ("Ravi M"; "Morgan Hale" when no pseudonym). */
export function workName(p: NameParts): string {
  return clean(p.workName) || clean(p.displayName) || legalFullName(p);
}

/** First word of the work name, for greetings ("Hi Ravi"). */
export function workFirstName(p: NameParts): string {
  return workName(p).split(" ")[0] ?? "";
}

/** True when the person works under a name different from their legal name. */
export function hasPseudonym(p: NameParts): boolean {
  const w = clean(p.workName);
  return w.length > 0 && w.toLowerCase() !== legalFullName(p).toLowerCase();
}

/**
 * Internal payroll/HR tables: "Rohan Mehta (Ravi M)" when a pseudonym exists, else the
 * legal name. Only for audiences already allowed to see legal names.
 */
export function legalWithWorkName(p: NameParts): string {
  const legal = legalFullName(p);
  return hasPseudonym(p) ? `${legal} (${clean(p.workName)})` : legal;
}
