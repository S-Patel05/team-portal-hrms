/**
 * Foundation base seed: company settings, team types, teams, employees (with Better Auth
 * users), memberships, an allowlisted alternate email, and welcome notifications.
 * Idempotent: rows are matched by natural keys and never duplicated.
 */
import type { OrgTimeZone } from "../region/zones";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { companySettings } from "@/modules/settings/schema";
import { allowedEmails, employees, teamMemberships, teamTypes, teams } from "@/modules/org/schema";
import { notifications } from "../notifications/schema";
import { provisionUserForEmployee } from "@/modules/identity/service";
import { deriveDisplayName } from "@/modules/org/names";
import { recordOwnerIfUnset } from "../authz/owner";
import { normalizeEmail } from "../auth/gate";
import { encryptValue, last4Of, StaticKeyProvider } from "../crypto/envelope";
import type { SeedContext } from "../seed-types";
import { SEED_EMAIL_DOMAIN } from "../env";

/** Zones and currencies of the India + US demo company. */
export const DEMO_REGION: { timeZones: OrgTimeZone[]; baseCurrency: "INR"; payoutCurrency: null } = {
  timeZones: [
    { id: "Asia/Kolkata", label: "India Office", clock: true, isDefault: true },
    { id: "America/New_York", label: "US Eastern Office", clock: true, isDefault: false },
  ],
  baseCurrency: "INR",
  payoutCurrency: null,
};

export const COMPANY = {
  name: "Example Co",
  legalName: "Example Co",
  contact: {
    email: "info@example.com",
    phone: "+1 (555) 010-0100",
    address: "India and United States",
    website: "example.com",
  },
};

type Seed = {
  code: string;
  /** Fictional legal first name. */
  first: string;
  /** Fictional legal last name. */
  last: string;
  work?: string;
  email: string;
  role: "super_admin" | "admin" | "manager" | "team_lead" | "employee";
  designation: string;
  department: string;
  tz: string;
  city?: string;
  country?: string;
  joined: string;
  type?: "full_time" | "part_time" | "contract" | "intern";
  location?: "remote" | "office" | "hybrid";
  manager?: string;
  bank?: { name: string; account: string };
  phone?: string;
  pronouns?: string;
};

/**
 * Fictional India + US demo roster. The India employees use Asia/Kolkata and INR; the US
 * employees use America/New_York and USD. Emails use example.com and are not real accounts.
 */
export const SEED_EMPLOYEES: Seed[] = [
  { code: "EMP-001", first: "Morgan", last: "Hale", email: "morgan@example.com", role: "super_admin", designation: "Founder", department: "Leadership", tz: "America/New_York", city: "New York", country: "United States", joined: "2023-03-01", location: "hybrid", phone: "+1 555 010 0100" },
  { code: "EMP-002", first: "Arjun", last: "Mehta", email: "arjun.mehta@example.com", role: "super_admin", designation: "Senior Full-Stack Engineer", department: "Technical Delivery", tz: "Asia/Kolkata", city: "Ahmedabad", country: "India", joined: "2026-01-01", manager: "EMP-001", pronouns: "he/him" },
  { code: "EMP-003", first: "Rohan", last: "Patel", email: "rohan.patel@example.com", role: "manager", designation: "Operations Manager", department: "Operations", tz: "Asia/Kolkata", city: "Gandhinagar", country: "India", joined: "2023-05-02", manager: "EMP-001" },
  { code: "EMP-004", first: "Priya", last: "Shah", email: "priya.shah@example.com", role: "team_lead", designation: "Engineering Lead", department: "Technical Delivery", tz: "Asia/Kolkata", city: "Bengaluru", country: "India", joined: "2024-01-15", manager: "EMP-003", pronouns: "she/her" },
  { code: "EMP-005", first: "Ananya", last: "Desai", email: "ananya.desai@example.com", role: "admin", designation: "HR & Operations Administrator", department: "People & Operations", tz: "Asia/Kolkata", city: "Ahmedabad", country: "India", joined: "2023-06-12", manager: "EMP-001", pronouns: "she/her" },
  { code: "EMP-006", first: "Kavya", last: "Iyer", email: "kavya.iyer@example.com", role: "team_lead", designation: "Design Lead", department: "Product Design", tz: "Asia/Kolkata", city: "Pune", country: "India", joined: "2024-03-04", manager: "EMP-003", pronouns: "she/her" },
  { code: "EMP-007", first: "Ishita", last: "Rao", email: "ishita.rao@example.com", role: "employee", designation: "Frontend Engineer", department: "Technical Delivery", tz: "Asia/Kolkata", city: "Surat", country: "India", joined: "2025-02-17", manager: "EMP-004", pronouns: "she/her" },
  { code: "EMP-008", first: "Dev", last: "Mehta", email: "dev.mehta@example.com", role: "employee", designation: "Backend Engineer", department: "Technical Delivery", tz: "Asia/Kolkata", city: "Vadodara", country: "India", joined: "2025-04-07", manager: "EMP-004", pronouns: "he/him" },
  { code: "EMP-009", first: "Neha", last: "Kapoor", email: "neha.kapoor@example.com", role: "employee", designation: "Product Designer", department: "Product Design", tz: "Asia/Kolkata", city: "Mumbai", country: "India", joined: "2025-06-02", manager: "EMP-006", pronouns: "she/her" },
  { code: "EMP-010", first: "Kunal", last: "Joshi", email: "kunal.joshi@example.com", role: "employee", designation: "QA Engineer", department: "Technical Delivery", tz: "Asia/Kolkata", city: "Hyderabad", country: "India", joined: "2025-08-11", manager: "EMP-004", pronouns: "he/him" },
  { code: "EMP-011", first: "Diya", last: "Trivedi", email: "diya.trivedi@example.com", role: "employee", designation: "Business Analyst", department: "Client Delivery", tz: "Asia/Kolkata", city: "Ahmedabad", country: "India", joined: "2025-09-01", manager: "EMP-003", pronouns: "she/her" },
  { code: "EMP-012", first: "Lucas", last: "Moreau", email: "lucas.moreau@example.com", role: "employee", designation: "Client Success Associate", department: "Client Delivery", tz: "America/New_York", city: "Jersey City", country: "United States", joined: "2026-03-02", type: "contract", manager: "EMP-001" },
  { code: "EMP-013", first: "Aditya", last: "Nair", email: "aditya.nair@example.com", role: "employee", designation: "DevOps Engineer", department: "Technical Delivery", tz: "Asia/Kolkata", city: "Pune", country: "India", joined: "2026-05-18", manager: "EMP-004", pronouns: "he/him" },
];

/** Alternate (personal) Google account allowlisted for the demo contractor (AUTH-03 demo). */
export const DEMO_ALTERNATE_EMAIL = "lucas.personal@example.net";

export const SEED_TEAM_TYPES = [
  { name: "Engineering", slug: "engineering", description: "Build and ship client and internal software." },
  { name: "Design", slug: "design", description: "Product, UX and visual design." },
  { name: "Operations", slug: "operations", description: "People, finance and company operations." },
  { name: "Client Pod", slug: "client-pod", description: "Cross-functional pod dedicated to one client account." },
  { name: "Sales", slug: "sales", description: "Business development and client success." },
];

export const SEED_TEAMS = [
  { name: "Platform Engineering", slug: "platform-engineering", type: "engineering", description: "Full-stack, mobile and DevOps delivery for client builds." },
  { name: "Product Design", slug: "product-design", type: "design", description: "UX research, interface and brand design." },
  { name: "Operations", slug: "operations", type: "operations", description: "People, payroll, finance and company operations." },
  { name: "Atlas Pod", slug: "atlas-pod", type: "client-pod", description: "Dedicated pod for the Atlas Logistics engagement." },
];

/** [teamSlug, employeeCode, isPrimary, isLead] */
export const SEED_MEMBERSHIPS: [string, string, boolean, boolean][] = [
  ["platform-engineering", "EMP-004", true, true],
  ["platform-engineering", "EMP-002", true, false],
  ["platform-engineering", "EMP-007", true, false],
  ["platform-engineering", "EMP-008", true, false],
  ["platform-engineering", "EMP-010", true, false],
  ["platform-engineering", "EMP-013", true, false],
  ["product-design", "EMP-006", true, true],
  ["product-design", "EMP-009", true, false],
  ["operations", "EMP-003", true, true],
  ["operations", "EMP-005", true, false],
  ["atlas-pod", "EMP-004", false, true],
  ["atlas-pod", "EMP-002", false, false],
  ["atlas-pod", "EMP-009", false, false],
  ["atlas-pod", "EMP-011", true, false],
  ["atlas-pod", "EMP-012", true, false],
];

function seedKeyProvider(): StaticKeyProvider | null {
  const kid = process.env.VAULT_KEY_ID;
  const raw = process.env.VAULT_PUBLIC_KEYS;
  if (!kid || !raw) return null;
  const pubs = Object.fromEntries(Object.entries(JSON.parse(raw) as Record<string, string>).map(([k, v]) => [k, Buffer.from(v, "base64").toString("utf8")]));
  return pubs[kid] ? new StaticKeyProvider(kid, pubs) : null;
}

/**
 * Refuse to "top up" a database seeded with an older roster: rows are matched by employee
 * code, so a stale database (e.g. EMP-002 = someone else, or a roster from an older version
 * of the demo) would silently keep the wrong people and every module seed would key off
 * swapped codes.
 */
async function assertRosterCurrent(db: Db) {
  const rows = await db.select({ code: employees.employeeCode, email: employees.workEmail }).from(employees);
  if (rows.length === 0) return;
  const byCode = new Map(SEED_EMPLOYEES.map((s) => [s.code, s.email]));
  const byEmail = new Map(SEED_EMPLOYEES.map((s) => [s.email, s.code]));
  const stale = rows.filter(
    (r) => (byCode.has(r.code) && byCode.get(r.code) !== r.email) || (byEmail.has(r.email) && byEmail.get(r.email) !== r.code),
  );
  if (stale.length) {
    throw new Error(`Seed roster changed (${stale.map((r) => r.code).join(", ")} no longer match): run \`pnpm db:reset\` to rebuild this database.`);
  }
}

export async function seedBase(db: Db, ctx: SeedContext) {
  await assertRosterCurrent(db);
  // Company settings. The demo company operates in India and the United States.
  await db
    .insert(companySettings)
    .values({ id: "company", name: COMPANY.name, legalName: COMPANY.legalName, contact: COMPANY.contact, workspaceDomain: SEED_EMAIL_DOMAIN, ...DEMO_REGION })
    .onConflictDoNothing();

  // Team types + teams
  for (const t of SEED_TEAM_TYPES) await db.insert(teamTypes).values(t).onConflictDoNothing();
  const typeRows = await db.select().from(teamTypes);
  const typeId = new Map(typeRows.map((t) => [t.slug, t.id]));
  for (const t of SEED_TEAMS) {
    await db
      .insert(teams)
      .values({ name: t.name, slug: t.slug, description: t.description, teamTypeId: typeId.get(t.type)! })
      .onConflictDoNothing();
  }
  for (const t of await db.select({ id: teams.id, slug: teams.slug }).from(teams)) ctx.teamIdBySlug.set(t.slug, t.id);

  // Employees (managers resolved in a second pass)
  const keys = seedKeyProvider();
  if (!keys) ctx.log("VAULT keys missing: bank accounts seeded with last-4 only (run `pnpm keys:dev --write`).");
  for (const s of SEED_EMPLOYEES) {
    const [existing] = await db.select({ id: employees.id }).from(employees).where(eq(employees.employeeCode, s.code));
    if (existing) continue;
    const [row] = await db
      .insert(employees)
      .values({
        employeeCode: s.code,
        firstName: s.first,
        lastName: s.last,
        workName: s.work ?? null,
        displayName: deriveDisplayName({ firstName: s.first, lastName: s.last, workName: s.work }),
        workEmail: s.email,
        phone: s.phone ?? null,
        designation: s.designation,
        department: s.department,
        employmentType: s.type ?? "full_time",
        workLocation: s.location ?? "remote",
        city: s.city ?? null,
        country: s.country ?? null,
        dateOfJoining: s.joined,
        timezone: s.tz,
        role: s.role,
        paymentMode: s.bank ? "bank_transfer" : "other",
        payCurrency: s.tz === "America/New_York" ? "USD" : "INR",
        bankName: s.bank?.name ?? null,
        // Bank accounts are held in the LEGAL name.
        bankAccountTitle: s.bank ? `${s.first} ${s.last}` : null,
        bankAccountLast4: s.bank ? last4Of(s.bank.account) : null,
        quietHoursStart: "21:00",
        quietHoursEnd: "08:00",
      })
      .returning({ id: employees.id });
    if (s.bank && keys) {
      const enc = encryptValue(s.bank.account, `employee:${row.id}:bank_account`, keys);
      await db.update(employees).set({ bankAccountEnc: enc }).where(eq(employees.id, row.id));
    }
  }
  const all = await db
    .select({ id: employees.id, code: employees.employeeCode, email: employees.workEmail, name: employees.displayName, userId: employees.userId })
    .from(employees);
  for (const e of all) {
    ctx.employeeIdByCode.set(e.code, e.id);
    ctx.employeeIdByEmail.set(e.email, e.id);
  }
  for (const s of SEED_EMPLOYEES) {
    if (!s.manager) continue;
    await db
      .update(employees)
      .set({ reportingManagerId: ctx.employeeIdByCode.get(s.manager)! })
      .where(and(eq(employees.employeeCode, s.code), isNull(employees.reportingManagerId)));
  }
  // The Owner (BUILD-CONTRACT §10): Morgan, unless an Owner is already recorded.
  await recordOwnerIfUnset(db, ctx.employeeIdByCode.get("EMP-001")!);

  // Better Auth users (1:1)
  for (const e of all) {
    await provisionUserForEmployee(db, { id: e.id, workEmail: e.email, displayName: e.name, userId: e.userId });
  }

  // Memberships
  for (const [slug, code, isPrimary, isLead] of SEED_MEMBERSHIPS) {
    const teamId = ctx.teamIdBySlug.get(slug)!;
    const employeeId = ctx.employeeIdByCode.get(code)!;
    const [m] = await db
      .select({ id: teamMemberships.id })
      .from(teamMemberships)
      .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.employeeId, employeeId), isNull(teamMemberships.leftAt)));
    if (!m) await db.insert(teamMemberships).values({ teamId, employeeId, isPrimary, isLead });
  }

  // Alternate Google account allowlisted for the US contractor (AUTH-03 demo).
  const lucas = ctx.employeeIdByCode.get("EMP-012")!;
  const altEmail = normalizeEmail(DEMO_ALTERNATE_EMAIL);
  const [alt] = await db.select({ id: allowedEmails.id }).from(allowedEmails).where(eq(allowedEmails.email, altEmail));
  if (!alt) {
    await db.insert(allowedEmails).values({ employeeId: lucas, email: altEmail, note: "Personal Google account used while travelling", addedBy: ctx.employeeIdByCode.get("EMP-005") });
  }

  // Welcome notifications (in-app only).
  const ids = [...ctx.employeeIdByCode.values()];
  const existing = await db
    .select({ r: notifications.recipientId })
    .from(notifications)
    .where(and(inArray(notifications.recipientId, ids), eq(notifications.dedupeKey, "welcome")));
  const have = new Set(existing.map((e) => e.r));
  const ananya = ctx.employeeIdByCode.get("EMP-005")!;
  const rows = ids
    .filter((id) => !have.has(id))
    .map((id) => ({
      recipientId: id,
      type: "system.notice",
      category: "system",
      title: "Welcome to the portal",
      body: "Your workday, leave, salary records and the requirements engine now live in one place. Press ⌘K to jump anywhere.",
      href: "/dashboard",
      actorId: ananya,
      dedupeKey: "welcome",
    }));
  if (rows.length) await db.insert(notifications).values(rows);
  ctx.log(`base: ${all.length} employees, ${ctx.teamIdBySlug.size} teams`);
}
