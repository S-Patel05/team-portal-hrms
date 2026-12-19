import { CURRENCY_CODES, isCurrency } from "@/platform/money";

/**
 * What `pnpm db:setup:production` creates, read from the environment. Pure: no database
 * imports, so the sign-in gate unit test can check it.
 *
 * Nothing about a real company lives in the repository: the organisation and its first
 * accounts come from these variables (documented in the README, "Production setup"):
 *
 * | Variable                  | Required | Example                                      |
 * |---------------------------|----------|----------------------------------------------|
 * | SETUP_ORG_NAME            | yes      | `Example Co`                                 |
 * | SETUP_ORG_LEGAL_NAME      | no       | `Example Co LLC` (default: SETUP_ORG_NAME)   |
 * | SETUP_ORG_DOMAIN          | yes      | `example.com` (the Google Workspace domain)  |
 * | SETUP_OWNER_EMAIL         | yes      | `morgan@example.com`                         |
 * | SETUP_OWNER_NAME          | yes      | `Morgan Hale` (the name shown in the portal) |
 * | SETUP_OWNER_LEGAL_NAME    | no       | `Morgan A. Hale` (slips and contracts)       |
 * | SETUP_OWNER_TITLE         | no       | `Founder` (default: `Owner`)                 |
 * | SETUP_SUPERADMIN_EMAILS   | no       | `Rohan Mehta <rohan@example.com>, ...`       |
 * | SETUP_TIME_ZONES          | no       | `Europe/London, America/New_York` (first = default) |
 * | SETUP_TIMEZONE            | no       | Older single-zone form of SETUP_TIME_ZONES    |
 * | SETUP_HOLIDAY_CALENDARS   | no       | `US` (default), `US,PK`, or `none`           |
 * | SETUP_SECOND_TIMEZONE     | no       | Older form: one extra zone appended to the list |
 * | SETUP_BASE_CURRENCY       | no       | `USD` (the default; contract currency)       |
 * | SETUP_PAYOUT_CURRENCY     | no       | `INR` (only for cross-border payroll)        |
 *
 * The zone and currency variables are optional: unset, they keep the defaults (or what an
 * existing database already has); all of them can be changed later in Settings.
 *
 * The Owner (BUILD-CONTRACT §10) is the first account, EMP-001; further Super Admins follow
 * in the listed order (EMP-002, …). Every account must be on SETUP_ORG_DOMAIN, because the
 * Google sign-in gate admits primary identities on the Workspace domain only.
 */
import { MAX_ORG_TIME_ZONES, parseZoneList } from "@/platform/region/zones";

export type ProductionPerson = {
  code: string;
  firstName: string;
  lastName: string;
  workName: string | null;
  email: string;
  designation: string;
  department: string;
  timezone: string;
  country: string | null;
  city: string | null;
  joined: string;
  employmentType: "full_time";
  workLocation: "remote" | "hybrid";
  /** Employee code of the reporting manager. */
  manager: string | null;
  /** True for the Owner (the first account). */
  owner: boolean;
};

export type ProductionOrg = {
  name: string;
  legalName: string;
  /** Bare Google Workspace domain, lower-cased. */
  domain: string;
  /** IANA zone: the company default zone and everyone's zone at setup (UTC when none is given). */
  timezone: string;
  /**
   * The company's zones from SETUP_TIME_ZONES (first = default). Empty = none given: the portal
   * counts days in UTC and the Launch hub asks the admin to choose.
   */
  timeZones: string[];
  /** Built-in holiday calendar codes to load (upper-cased). */
  holidayCalendars: string[];
  /** Base (contract) currency (SETUP_BASE_CURRENCY); undefined = not given (USD on a new database). */
  baseCurrency?: string;
  /** Payout currency for cross-border payroll (SETUP_PAYOUT_CURRENCY); undefined = not given. */
  payoutCurrency?: string;
};

export type ProductionPlan = { org: ProductionOrg; people: ProductionPerson[] };

/** The variables `parseProductionSetupEnv` reads (for docs and error messages). */
export const PRODUCTION_SETUP_ENV = [
  "SETUP_ORG_NAME",
  "SETUP_ORG_LEGAL_NAME",
  "SETUP_ORG_DOMAIN",
  "SETUP_OWNER_EMAIL",
  "SETUP_OWNER_NAME",
  "SETUP_OWNER_LEGAL_NAME",
  "SETUP_OWNER_TITLE",
  "SETUP_SUPERADMIN_EMAILS",
  "SETUP_TIME_ZONES",
  "SETUP_TIMEZONE",
  "SETUP_HOLIDAY_CALENDARS",
  "SETUP_SECOND_TIMEZONE",
  "SETUP_BASE_CURRENCY",
  "SETUP_PAYOUT_CURRENCY",
] as const;

/** The zone used when SETUP_TIME_ZONES is not set (the Launch hub then asks for the real ones). */
export const DEFAULT_SETUP_TIMEZONE = "UTC";
export const DEFAULT_SETUP_HOLIDAY_CALENDARS = ["US"];

/** Missing or invalid SETUP_* variables; lists every problem at once. */
export class ProductionSetupConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(
      `Production setup needs its configuration:\n  - ${problems.join("\n  - ")}\n` +
        "Set the SETUP_* variables (see README, \"Production setup\") and run again. Example:\n" +
        '  SETUP_ORG_NAME="Example Co" SETUP_ORG_DOMAIN=example.com SETUP_OWNER_EMAIL=morgan@example.com SETUP_OWNER_NAME="Morgan Hale" pnpm db:setup:production',
    );
    this.name = "ProductionSetupConfigError";
  }
}

const EMAIL_RE = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
const DOMAIN_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/;

/** "@Example.com", "https://example.com/", " example.com. " → "example.com". */
export function normalizeDomain(v: string): string {
  return v
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/^https?:\/\//i, "")
    .replace(/^@/, "")
    .replace(/[/.]+$/, "")
    .trim()
    .toLowerCase();
}

/** "Morgan Hale" → first "Morgan", last "Hale"; "Ana María de la Cruz" → "Ana", "María de la Cruz". */
export function splitName(full: string): { firstName: string; lastName: string } | null {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

/**
 * `SETUP_SUPERADMIN_EMAILS`: comma-separated `Name <email>` entries (quotes around the name
 * are allowed). Returns the entries, or the problems found.
 */
export function parseSuperAdminList(value: string | undefined): { entries: { name: string; email: string }[]; problems: string[] } {
  const entries: { name: string; email: string }[] = [];
  const problems: string[] = [];
  if (!value?.trim()) return { entries, problems };
  for (const raw of value.split(",").map((s) => s.trim()).filter(Boolean)) {
    const m = /^"?([^"<>]*?)"?\s*<\s*([^<>\s]+)\s*>$/.exec(raw);
    if (!m || !m[1].trim()) {
      problems.push(`SETUP_SUPERADMIN_EMAILS: "${raw}" is not in the form Name <email>.`);
      continue;
    }
    entries.push({ name: m[1].trim(), email: m[2].trim().toLowerCase() });
  }
  return { entries, problems };
}

function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz.includes("/") || tz === "UTC";
  } catch {
    return false;
  }
}

/** YYYY-MM-DD of `now` in `tz`. */
function dateIn(now: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/**
 * Read the production setup plan from `env`. Throws `ProductionSetupConfigError` naming every
 * missing or invalid variable. `now` dates everyone's joining date (today in the company zone).
 */
export function parseProductionSetupEnv(env: Record<string, string | undefined> = process.env, now: Date = new Date()): ProductionPlan {
  const problems: string[] = [];
  const val = (k: (typeof PRODUCTION_SETUP_ENV)[number]) => env[k]?.trim() || "";

  const name = val("SETUP_ORG_NAME");
  if (!name) problems.push("SETUP_ORG_NAME is missing (the company name shown in the portal).");
  const legalName = val("SETUP_ORG_LEGAL_NAME") || name;

  const domain = normalizeDomain(val("SETUP_ORG_DOMAIN"));
  if (!domain) problems.push("SETUP_ORG_DOMAIN is missing (the Google Workspace domain, e.g. example.com).");
  else if (!DOMAIN_RE.test(domain)) problems.push(`SETUP_ORG_DOMAIN "${domain}" is not a bare domain like example.com.`);

  // SETUP_TIME_ZONES lists the company's zones (first = default); SETUP_TIMEZONE is the older one-zone form.
  const zoneVar = val("SETUP_TIME_ZONES") ? "SETUP_TIME_ZONES" : "SETUP_TIMEZONE";
  const parsedZones = parseZoneList(val(zoneVar));
  for (const bad of parsedZones.invalid) problems.push(`${zoneVar} "${bad}" is not an IANA time zone like America/New_York.`);
  if (parsedZones.zones.length > MAX_ORG_TIME_ZONES) problems.push(`${zoneVar} lists ${parsedZones.zones.length} zones; the most is ${MAX_ORG_TIME_ZONES}.`);
  const timeZones = parsedZones.invalid.length ? [] : parsedZones.zones.slice(0, MAX_ORG_TIME_ZONES);
  const timezone = timeZones[0] ?? DEFAULT_SETUP_TIMEZONE;

  // SETUP_SECOND_TIMEZONE is the older two-zone form: its zone is appended to the list (after the
  // default zone, which is UTC when no list was given).
  const secondaryTimezone = val("SETUP_SECOND_TIMEZONE") || undefined;
  if (secondaryTimezone && !validTimeZone(secondaryTimezone)) problems.push(`SETUP_SECOND_TIMEZONE "${secondaryTimezone}" is not an IANA time zone like Europe/London.`);
  else if (secondaryTimezone && !timeZones.includes(secondaryTimezone) && timeZones.length < MAX_ORG_TIME_ZONES) {
    if (!timeZones.length) timeZones.push(DEFAULT_SETUP_TIMEZONE);
    if (!timeZones.includes(secondaryTimezone)) timeZones.push(secondaryTimezone);
  }
  const baseCurrency = val("SETUP_BASE_CURRENCY").toUpperCase() || undefined;
  if (baseCurrency && !isCurrency(baseCurrency)) problems.push(`SETUP_BASE_CURRENCY "${baseCurrency}" is not a supported currency (${CURRENCY_CODES.join(", ")}).`);
  const payoutCurrency = val("SETUP_PAYOUT_CURRENCY").toUpperCase() || undefined;
  if (payoutCurrency && !isCurrency(payoutCurrency)) problems.push(`SETUP_PAYOUT_CURRENCY "${payoutCurrency}" is not a supported currency (${CURRENCY_CODES.join(", ")}).`);

  const holidayCalendars = /^none$/i.test(val("SETUP_HOLIDAY_CALENDARS"))
    ? []
    : val("SETUP_HOLIDAY_CALENDARS")
    ? [...new Set(val("SETUP_HOLIDAY_CALENDARS").split(",").map((c) => c.trim().toUpperCase()).filter(Boolean))]
    : [...DEFAULT_SETUP_HOLIDAY_CALENDARS];

  const seen = new Set<string>();
  const checkEmail = (label: string, email: string): boolean => {
    if (!EMAIL_RE.test(email)) {
      problems.push(`${label} "${email}" is not a plain email address.`);
      return false;
    }
    if (domain && DOMAIN_RE.test(domain) && !email.endsWith(`@${domain}`)) {
      problems.push(`${label} "${email}" is not on ${domain}: accounts must sign in with the Workspace domain.`);
      return false;
    }
    if (seen.has(email)) {
      problems.push(`${label} "${email}" is listed twice.`);
      return false;
    }
    seen.add(email);
    return true;
  };

  const people: ProductionPerson[] = [];
  const base = (code: string, email: string, names: { firstName: string; lastName: string; workName: string | null }, extra: Partial<ProductionPerson>): ProductionPerson => ({
    code,
    ...names,
    email,
    designation: "Administrator",
    department: "Leadership",
    timezone,
    country: null,
    city: null,
    joined: validTimeZone(timezone) ? dateIn(now, timezone) : now.toISOString().slice(0, 10),
    employmentType: "full_time",
    workLocation: "remote",
    manager: null,
    owner: false,
    ...extra,
  });

  // The Owner.
  const ownerEmail = val("SETUP_OWNER_EMAIL").toLowerCase();
  const ownerName = val("SETUP_OWNER_NAME");
  const ownerLegal = val("SETUP_OWNER_LEGAL_NAME");
  if (!ownerEmail) problems.push("SETUP_OWNER_EMAIL is missing (the Owner's Google Workspace address).");
  if (!ownerName) problems.push('SETUP_OWNER_NAME is missing (first and last name, e.g. "Morgan Hale").');
  const shown = ownerName ? splitName(ownerName) : null;
  if (ownerName && !shown) problems.push(`SETUP_OWNER_NAME "${ownerName}" needs a first and a last name.`);
  const legal = ownerLegal ? splitName(ownerLegal) : shown;
  if (ownerLegal && !legal) problems.push(`SETUP_OWNER_LEGAL_NAME "${ownerLegal}" needs a first and a last name.`);
  const ownerOk = ownerEmail ? checkEmail("SETUP_OWNER_EMAIL", ownerEmail) : false;
  if (ownerOk && shown && legal) {
    const legalFull = `${legal.firstName} ${legal.lastName}`;
    people.push(
      base("EMP-001", ownerEmail, { ...legal, workName: legalFull === ownerName.replace(/\s+/g, " ") ? null : ownerName.replace(/\s+/g, " ") }, {
        designation: val("SETUP_OWNER_TITLE") || "Owner",
        owner: true,
      }),
    );
  }

  // Further Super Admins, in order.
  const admins = parseSuperAdminList(env.SETUP_SUPERADMIN_EMAILS);
  problems.push(...admins.problems);
  admins.entries.forEach((a, i) => {
    const names = splitName(a.name);
    if (!names) {
      problems.push(`SETUP_SUPERADMIN_EMAILS: "${a.name}" needs a first and a last name.`);
      return;
    }
    if (!checkEmail("SETUP_SUPERADMIN_EMAILS entry", a.email)) return;
    people.push(base(`EMP-${String(i + 2).padStart(3, "0")}`, a.email, { ...names, workName: null }, { manager: "EMP-001" }));
  });

  if (problems.length) throw new ProductionSetupConfigError(problems);
  return { org: { name, legalName, domain, timezone, timeZones, holidayCalendars, baseCurrency, payoutCurrency }, people };
}

export function productionEmails(plan: ProductionPlan): string[] {
  return plan.people.map((p) => p.email);
}

export function productionOwnerEmail(plan: ProductionPlan): string {
  return plan.people.find((p) => p.owner)!.email;
}
