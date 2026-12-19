/**
 * Roster import (Launch step 7): read a CSV or XLSX roster, map its columns, and check every row
 * before anything is created. CLIENT-SAFE and PURE (no server imports): the service passes in what the
 * database already holds (`RosterContext`), so every rule here is unit-tested.
 *
 * Safety rules:
 * - Formula injection: a cell that starts with = + - @ (or a tab / carriage return) is refused, so a
 *   value that a spreadsheet would run as a formula never gets into the portal and back out in an export.
 *   Everything we write back out (the template, the problems file) goes through `csvCell`.
 * - Legal names (BUILD-CONTRACT §9) must look like a name on a CNIC or passport: letters, spaces,
 *   hyphens, apostrophes and full stops; no numbers, emails or placeholders such as "TBD".
 * - Emails are unique across the file and the portal: work emails, alternate Google emails, and each
 *   other. A manager must already be in the portal or be another row in the same file.
 */
import { normalizeEmail } from "@/platform/auth/gate";
import { ROLES, ROLE_LABELS, type Role } from "@/platform/authz/permissions";
import { EMPLOYMENT_TYPES, WORK_LOCATIONS, type EmploymentType, type WorkLocation } from "./fields";

export type RosterCell = string | number | boolean | Date | null | undefined;

export const ROSTER_COLUMNS = [
  { key: "employeeCode", header: "Employee ID", aliases: ["employee id", "emp id", "employee code", "code", "id"], example: "EMP-003", help: "Optional. Leave blank and the portal numbers people for you." },
  { key: "legalFirstName", header: "Legal first name", aliases: ["legal first name", "first name", "firstname", "given name"], example: "Leah", help: "As on the CNIC or passport." },
  { key: "legalLastName", header: "Legal last name", aliases: ["legal last name", "last name", "lastname", "surname", "family name"], example: "Fischer", help: "As on the CNIC or passport." },
  { key: "workName", header: "Work name", aliases: ["work name", "preferred name", "display name", "pseudonym"], example: "Leah F", help: "Optional. Used everywhere except slips and contracts." },
  { key: "workEmail", header: "Work email", aliases: ["work email", "email", "company email", "work e-mail"], example: "leah@example.com", help: "On your company domain. Used to sign in." },
  { key: "alternateEmail", header: "Alternate Google email", aliases: ["alternate google email", "alternate email", "personal google email", "google email", "personal email"], example: "", help: "Optional. A personal Google account that may also sign in." },
  { key: "title", header: "Job title", aliases: ["job title", "title", "designation", "position"], example: "Team Lead, Delivery", help: "" },
  { key: "department", header: "Department", aliases: ["department", "dept"], example: "Technical Delivery", help: "" },
  { key: "teams", header: "Teams", aliases: ["teams", "team", "team(s)"], example: "Delivery", help: "Optional. Separate several teams with ; (the first is the main team)." },
  { key: "managerEmail", header: "Manager email", aliases: ["manager email", "manager", "reports to", "reporting manager", "reports to email"], example: "ravi@example.com", help: "Optional. Someone in the portal or in this file." },
  { key: "role", header: "Role", aliases: ["role", "access", "access role"], example: "Team Lead", help: "Employee, Team Lead, Manager, Admin or Super Admin. Blank = Employee." },
  { key: "startDate", header: "Start date", aliases: ["start date", "joining date", "date of joining", "joined", "start"], example: "2026-01-15", help: "YYYY-MM-DD." },
  { key: "employmentType", header: "Employment type", aliases: ["employment type", "type", "contract type"], example: "Full time", help: "Full time, Part time, Contractor or Intern. Blank = Full time." },
  { key: "location", header: "Location", aliases: ["location", "work location", "work mode"], example: "Remote", help: "Remote, Office or Hybrid. Blank = Remote." },
  { key: "timezone", header: "Time zone", aliases: ["time zone", "timezone", "tz"], example: "America/New_York", help: "America/New_York, Europe/London, Asia/Kolkata … Blank = the company's main zone." },
  { key: "salaryUsd", header: "Monthly salary", aliases: ["usd salary", "salary", "salary usd", "monthly salary", "basic salary", "monthly salary usd", "basic", "monthly basic salary"], example: "1000", help: "Optional. Monthly basic salary in the company's base currency (Settings › Company)." },
] as const;

export type RosterColumnKey = (typeof ROSTER_COLUMNS)[number]["key"];
export const REQUIRED_COLUMNS: RosterColumnKey[] = ["legalFirstName", "legalLastName", "workEmail", "title", "department", "startDate"];
export const MAX_ROSTER_ROWS = 500;

const COLUMN_LABEL = Object.fromEntries(ROSTER_COLUMNS.map((c) => [c.key, c.header])) as Record<RosterColumnKey, string>;
export const rosterColumnLabel = (key: RosterColumnKey) => COLUMN_LABEL[key];

// ------------------------------------------------------------------ cells and CSV

/** True when a spreadsheet would treat this text as a formula (CSV/formula injection). */
export function isFormulaLike(value: string): boolean {
  return /^[\t\r]/.test(value) || /^[=+\-@]/.test(value.trimStart());
}

/**
 * One CSV cell, safe to open in Excel or Google Sheets: formula-like text is prefixed with a quote
 * so it shows as text, and quotes, commas and line breaks are quoted.
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let s = String(value);
  if (typeof value === "string" && isFormulaLike(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsvText(rows: (string | number | null | undefined)[][]): string {
  return `${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/**
 * RFC 4180 CSV reader: quoted fields, doubled quotes, line breaks inside quotes, CRLF or LF, a UTF-8
 * BOM. Picks `;` or a tab as the separator when the header line uses it more than commas (European
 * Excel saves "CSV" with semicolons).
 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const counts = { ",": (firstLine.match(/,/g) ?? []).length, ";": (firstLine.match(/;/g) ?? []).length, "\t": (firstLine.match(/\t/g) ?? []).length };
  const sep = counts[";"] > counts[","] && counts[";"] >= counts["\t"] ? ";" : counts["\t"] > counts[","] ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      i++;
      continue;
    }
    if (ch === sep) {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += ch === "\r" && src[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += ch;
    i++;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** A spreadsheet cell as text: dates become YYYY-MM-DD (calendar date, never shifted by zone). */
export function cellText(cell: RosterCell): string {
  if (cell === null || cell === undefined) return "";
  if (cell instanceof Date) {
    if (Number.isNaN(cell.getTime())) return "";
    return `${cell.getUTCFullYear()}-${pad2(cell.getUTCMonth() + 1)}-${pad2(cell.getUTCDate())}`;
  }
  if (typeof cell === "number") return Number.isFinite(cell) ? String(cell) : "";
  if (typeof cell === "boolean") return cell ? "TRUE" : "FALSE";
  return String(cell);
}

const normHeader = (h: string) =>
  h
    .toLowerCase()
    .replace(/\*/g, "")
    .replace(/\((optional|required|usd|yyyy-mm-dd|as on id)\)/g, " ")
    .replace(/[_\s]+/g, " ")
    .trim();

export interface RosterRecord {
  /** Spreadsheet line number (the header is line 1). */
  line: number;
  values: Partial<Record<RosterColumnKey, string>>;
}

export interface RosterTable {
  /** Columns found, in file order. */
  columns: RosterColumnKey[];
  /** Headers we did not recognise (ignored). */
  ignored: string[];
  /** Problems with the file as a whole (missing columns, too many rows). Import is blocked. */
  fileErrors: string[];
  records: RosterRecord[];
}

/** Map the header row to our columns and turn every non-blank row into a record. */
export function readRosterTable(matrix: RosterCell[][]): RosterTable {
  const headerIndex = matrix.findIndex((r) => r.some((c) => cellText(c).trim() !== ""));
  if (headerIndex < 0) return { columns: [], ignored: [], fileErrors: ["The file is empty. Download the template and fill it in."], records: [] };
  const header = matrix[headerIndex]!.map((c) => cellText(c));
  const byIndex = new Map<number, RosterColumnKey>();
  const columns: RosterColumnKey[] = [];
  const ignored: string[] = [];
  header.forEach((raw, idx) => {
    const h = normHeader(raw);
    if (!h) return;
    const col = ROSTER_COLUMNS.find((c) => normHeader(c.header) === h || (c.aliases as readonly string[]).includes(h));
    if (col && !columns.includes(col.key)) {
      byIndex.set(idx, col.key);
      columns.push(col.key);
    } else ignored.push(raw.trim());
  });
  const fileErrors: string[] = [];
  const missing = REQUIRED_COLUMNS.filter((k) => !columns.includes(k));
  if (missing.length) fileErrors.push(`Missing ${missing.length === 1 ? "column" : "columns"}: ${missing.map((k) => COLUMN_LABEL[k]).join(", ")}. Use the template's headings.`);
  const records: RosterRecord[] = [];
  for (let r = headerIndex + 1; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    const values: Partial<Record<RosterColumnKey, string>> = {};
    let any = false;
    byIndex.forEach((key, idx) => {
      const v = cellText(row[idx]);
      if (v.trim() !== "") any = true;
      values[key] = v;
    });
    if (any) records.push({ line: r + 1, values });
  }
  if (records.length === 0 && !missing.length) fileErrors.push("The file has headings but no people. Add one row per person.");
  if (records.length > MAX_ROSTER_ROWS) fileErrors.push(`The file has ${records.length} people. Import at most ${MAX_ROSTER_ROWS} at a time.`);
  return { columns, ignored, fileErrors, records };
}

// ------------------------------------------------------------------ value rules

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PLACEHOLDERS = new Set(["tbd", "tba", "n/a", "na", "none", "null", "unknown", "test", "xxx", "x", "?", "-", "nil", "name", "first name", "last name", "same"]);

/** Problem with a LEGAL name part (first or last), or null. `which` names it in the message. */
export function legalNameProblem(raw: string, which: "first" | "last"): string | null {
  const v = raw.replace(/\s+/g, " ").trim();
  const label = which === "first" ? "legal first name" : "legal last name";
  if (!v) return `Enter the ${label} as on the CNIC or passport.`;
  if (v.length > 60) return `The ${label} is longer than 60 characters.`;
  if (v.includes("@")) return `The ${label} looks like an email address.`;
  if (/\d/.test(v)) return `A ${label} cannot contain numbers.`;
  if (PLACEHOLDERS.has(v.toLowerCase())) return `Use the real ${label}, not a placeholder like "${v}".`;
  if (!/^[\p{L}\p{M}][\p{L}\p{M}' .\-’]*$/u.test(v)) return `Use letters only in the ${label}. Spaces, hyphens, apostrophes and full stops are fine.`;
  if (!/\p{L}/u.test(v)) return `Enter the ${label} as on the CNIC or passport.`;
  return null;
}

const ROLE_ALIASES: Record<string, Role> = {
  employee: "employee",
  staff: "employee",
  "team lead": "team_lead",
  team_lead: "team_lead",
  lead: "team_lead",
  teamlead: "team_lead",
  manager: "manager",
  admin: "admin",
  administrator: "admin",
  "super admin": "super_admin",
  super_admin: "super_admin",
  superadmin: "super_admin",
};

export function parseRole(raw: string): Role | null {
  const v = raw.trim().toLowerCase().replace(/[-\s]+/g, " ");
  if (!v) return "employee";
  return ROLE_ALIASES[v] ?? ROLE_ALIASES[v.replace(/ /g, "_")] ?? null;
}

const EMPLOYMENT_ALIASES: Record<string, EmploymentType> = {
  "full time": "full_time",
  fulltime: "full_time",
  full_time: "full_time",
  permanent: "full_time",
  "part time": "part_time",
  parttime: "part_time",
  part_time: "part_time",
  contract: "contract",
  contractor: "contract",
  freelance: "contract",
  freelancer: "contract",
  intern: "intern",
  internship: "intern",
};

export function parseEmploymentType(raw: string): EmploymentType | null {
  const v = raw.trim().toLowerCase().replace(/[-\s]+/g, " ");
  if (!v) return "full_time";
  const hit = EMPLOYMENT_ALIASES[v] ?? EMPLOYMENT_ALIASES[v.replace(/ /g, "_")];
  return hit && (EMPLOYMENT_TYPES as readonly string[]).includes(hit) ? hit : null;
}

export function parseLocation(raw: string): WorkLocation | null {
  const v = raw.trim().toLowerCase();
  if (!v) return "remote";
  if (v === "wfh" || v === "work from home" || v === "home") return "remote";
  return (WORK_LOCATIONS as readonly string[]).includes(v) ? (v as WorkLocation) : null;
}

const TZ_ALIASES: Record<string, string> = {
  bst: "Europe/London",
  cet: "Europe/Paris",
  paris: "Europe/Paris",
  berlin: "Europe/Berlin",
  madrid: "Europe/Madrid",
  gst: "Asia/Dubai",
  singapore: "Asia/Singapore",
  sgt: "Asia/Singapore",
  tokyo: "Asia/Tokyo",
  jst: "Asia/Tokyo",
  sydney: "Australia/Sydney",
  lagos: "Africa/Lagos",
  nairobi: "Africa/Nairobi",
  pkt: "Asia/Karachi",
  pakistan: "Asia/Karachi",
  karachi: "Asia/Karachi",
  lahore: "Asia/Karachi",
  islamabad: "Asia/Karachi",
  et: "America/New_York",
  est: "America/New_York",
  edt: "America/New_York",
  eastern: "America/New_York",
  "us eastern": "America/New_York",
  "new york": "America/New_York",
  ct: "America/Chicago",
  cst: "America/Chicago",
  central: "America/Chicago",
  "us central": "America/Chicago",
  mt: "America/Denver",
  mst: "America/Denver",
  mountain: "America/Denver",
  pt: "America/Los_Angeles",
  pst: "America/Los_Angeles",
  pdt: "America/Los_Angeles",
  pacific: "America/Los_Angeles",
  "us pacific": "America/Los_Angeles",
  uk: "Europe/London",
  london: "Europe/London",
  ist: "Asia/Kolkata",
  india: "Asia/Kolkata",
  kolkata: "Asia/Kolkata",
  pht: "Asia/Manila",
  philippines: "Asia/Manila",
  manila: "Asia/Manila",
  uae: "Asia/Dubai",
  dubai: "Asia/Dubai",
  utc: "UTC",
  gmt: "UTC",
};

function validZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function parseTimeZone(raw: string, fallback: string): string | null {
  const v = raw.trim();
  if (!v) return fallback;
  const alias = TZ_ALIASES[v.toLowerCase()];
  if (alias) return alias;
  return v.includes("/") || v === "UTC" ? (validZone(v) ? v : null) : null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function isoIfReal(y: number, m: number, d: number): string | null {
  if (y < 1950 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/**
 * A start date: YYYY-MM-DD (or with slashes), "15 Jan 2026", "Jan 15, 2026", or an Excel date (the
 * reader already turned it into YYYY-MM-DD). Day/month-only numbers such as 03/04/2026 are refused:
 * they mean different days in different countries (day-first vs month-first).
 */
export function parseStartDate(raw: string): string | null {
  const v = raw.trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(v);
  if (m) return isoIfReal(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[\s-]+([A-Za-z]{3,9})\.?[\s,-]+(\d{4})$/.exec(v);
  if (m) {
    const mon = MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase());
    return mon < 0 ? null : isoIfReal(Number(m[3]), mon + 1, Number(m[1]));
  }
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(v);
  if (m) {
    const mon = MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase());
    return mon < 0 ? null : isoIfReal(Number(m[3]), mon + 1, Number(m[2]));
  }
  return null;
}

/** "USD 1,000", "$1,000.50", "EUR 900", "1000" → "1000.00"; null when it is not a plain positive amount. */
export function parseUsd(raw: string): string | null {
  const v = raw
    .trim()
    .replace(/^([a-z]{3}|us\$|\$|€|£|₹|rs\.?)\s*/i, "")
    .replace(/\s*([a-z]{3})$/i, "")
    .replace(/,/g, "")
    .trim();
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) return null;
  return n.toFixed(2);
}

/** Same rule as sign-in (Gmail ignores dots; googlemail.com is gmail.com), so duplicates are caught. */
export const normalizeRosterEmail = (raw: string) => normalizeEmail(raw);

// ------------------------------------------------------------------ validation

export interface RosterContext {
  /** Company workspace domain (work emails must be on it). */
  domain: string;
  /** Company main time zone (blank time zone cells). */
  defaultTimezone: string;
  /** Work emails already in the portal (lower-case). */
  existingWorkEmails: ReadonlySet<string>;
  /** Alternate sign-in emails already allowed (lower-case). */
  existingAlternateEmails: ReadonlySet<string>;
  /** Employee codes already used (upper-case). */
  existingCodes: ReadonlySet<string>;
  /** Active people who can be a manager, by work email (lower-case). */
  managers: ReadonlyMap<string, { id: string; name: string }>;
  /** Teams by lower-case name. */
  teams: ReadonlyMap<string, { id: string; name: string }>;
  /** Roles the importer may give. */
  assignableRoles: readonly Role[];
  /** May the importer add salaries (compensation.manage)? */
  canSetSalary: boolean;
  /** Create teams that do not exist yet (else an unknown team is a problem). */
  createMissingTeams: boolean;
}

export interface RosterProblem {
  field: RosterColumnKey | "row";
  message: string;
}

export interface RosterPerson {
  employeeCode: string | null;
  firstName: string;
  lastName: string;
  workName: string | null;
  workEmail: string;
  alternateEmail: string | null;
  designation: string;
  department: string;
  /** Team names (the first is the main team); existing teams keep their stored spelling. */
  teams: string[];
  managerEmail: string | null;
  role: Role;
  dateOfJoining: string;
  employmentType: EmploymentType;
  workLocation: WorkLocation;
  timezone: string;
  /** "1000.00", or null. */
  salaryUsd: string | null;
}

export interface RosterRowResult {
  line: number;
  /** The values as read (for the preview table). */
  values: Partial<Record<RosterColumnKey, string>>;
  person: RosterPerson | null;
  errors: RosterProblem[];
  warnings: RosterProblem[];
}

export interface RosterPreview {
  fileErrors: string[];
  ignoredColumns: string[];
  rows: RosterRowResult[];
  valid: number;
  invalid: number;
  teamsToCreate: string[];
  /**
   * New teams nobody in the file will lead (no Team Lead or Manager has it as their main team).
   * Leave and reports route through team leads, so the review step warns about these.
   */
  teamsWithoutLead: string[];
  /** True when nothing blocks the import. */
  ready: boolean;
}

const clean = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const roleLabel = (r: Role) => ROLE_LABELS[r];

/** Validate every record against the file itself and what the portal already holds. Pure. */
export function validateRoster(table: RosterTable, ctx: RosterContext): RosterPreview {
  const workSeen = new Map<string, number>();
  const altSeen = new Map<string, number>();
  const codeSeen = new Map<string, number>();
  for (const rec of table.records) {
    const w = normalizeRosterEmail(rec.values.workEmail ?? "");
    if (w && !workSeen.has(w)) workSeen.set(w, rec.line);
  }
  const teamsToCreate = new Map<string, string>();

  const rows: RosterRowResult[] = table.records.map((rec) => {
    const errors: RosterProblem[] = [];
    const warnings: RosterProblem[] = [];
    const v = rec.values;
    const bad = (field: RosterProblem["field"], message: string) => errors.push({ field, message });

    // Formula injection and control characters, for every cell.
    for (const col of ROSTER_COLUMNS) {
      const raw = v[col.key];
      if (!raw) continue;
      // A negative salary starts with "-" too: say what is really wrong before the formula rule.
      if (col.key === "salaryUsd" && /^\s*-\s*([A-Z]{3}|US\$|\$|€|£|₹)?\s*[\d.,]+\s*$/i.test(raw)) bad(col.key, "A salary cannot be negative. Enter the monthly amount in the company's base currency, like 1000.");
      else if (isFormulaLike(raw)) bad(col.key, `Starts with ${/^[\t\r]/.test(raw) ? "a tab or line break" : `"${raw.trimStart()[0]}"`}. Formulas are not allowed. Type the value as plain text.`);
      else if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(raw)) bad(col.key, "Has hidden characters. Retype it.");
    }
    const formulaCols = new Set(errors.map((e) => e.field));
    const ok = (k: RosterColumnKey) => !formulaCols.has(k);

    const firstName = clean(v.legalFirstName);
    const lastName = clean(v.legalLastName);
    // The example person (column help, the template's Example sheet) copied in by mistake must never
    // become a real person, even with a field changed: the name and the example email are enough.
    if (firstName.toLowerCase() === EXAMPLE_PERSON.first && lastName.toLowerCase() === EXAMPLE_PERSON.last && normalizeRosterEmail(v.workEmail ?? "") === `${EXAMPLE_PERSON.emailUser}@${ctx.domain}`) {
      bad("row", "This is the example row from the template. Delete it, then check the file again.");
    }
    if (ok("legalFirstName")) {
      const p = legalNameProblem(firstName, "first");
      if (p) bad("legalFirstName", p);
    }
    if (ok("legalLastName")) {
      const p = legalNameProblem(lastName, "last");
      if (p) bad("legalLastName", p);
    }
    if (firstName && lastName && firstName === firstName.toUpperCase() && lastName === lastName.toUpperCase() && /\p{Lu}{2}/u.test(firstName + lastName)) {
      warnings.push({ field: "legalFirstName", message: "The legal name is in capitals. Check it matches the ID document." });
    }

    const workName = clean(v.workName) || null;
    if (workName && ok("workName")) {
      if (workName.length < 2 || workName.length > 80) bad("workName", "Use 2 to 80 characters for the work name, or leave it blank.");
      else if (workName.includes("@")) bad("workName", "The work name looks like an email address.");
    }

    // Work email
    const workEmail = normalizeRosterEmail(v.workEmail ?? "");
    if (ok("workEmail")) {
      if (!workEmail) bad("workEmail", "Enter the work email.");
      else if (!EMAIL_RE.test(workEmail)) bad("workEmail", `"${workEmail}" is not an email address.`);
      else if (!workEmail.endsWith(`@${ctx.domain}`)) bad("workEmail", `Use an @${ctx.domain} address. Put a personal Google account in "Alternate Google email".`);
      else if (workSeen.get(workEmail) !== rec.line) bad("workEmail", `Same work email as line ${workSeen.get(workEmail)}.`);
      else if (ctx.existingWorkEmails.has(workEmail) || ctx.existingAlternateEmails.has(workEmail)) bad("workEmail", "Someone in the portal already has this email.");
    }

    // Alternate Google email
    const alternateEmail = normalizeRosterEmail(v.alternateEmail ?? "") || null;
    if (alternateEmail && ok("alternateEmail")) {
      if (!EMAIL_RE.test(alternateEmail)) bad("alternateEmail", `"${alternateEmail}" is not an email address.`);
      else if (alternateEmail === workEmail) bad("alternateEmail", "The alternate email is the same as the work email. Leave it blank.");
      else if (alternateEmail.endsWith(`@${ctx.domain}`)) bad("alternateEmail", `Use a personal Google account here, not an @${ctx.domain} address.`);
      else if (workSeen.has(alternateEmail)) bad("alternateEmail", `This is the work email on line ${workSeen.get(alternateEmail)}.`);
      else if (altSeen.has(alternateEmail)) bad("alternateEmail", `Same alternate email as line ${altSeen.get(alternateEmail)}.`);
      else if (ctx.existingAlternateEmails.has(alternateEmail) || ctx.existingWorkEmails.has(alternateEmail)) bad("alternateEmail", "This email already signs in to the portal for someone.");
      if (!altSeen.has(alternateEmail)) altSeen.set(alternateEmail, rec.line);
    }

    // Employee ID
    const code = clean(v.employeeCode).toUpperCase() || null;
    if (code && ok("employeeCode")) {
      if (!/^EMP-\d{3,6}$/.test(code)) bad("employeeCode", "Use the format EMP-012, or leave it blank.");
      else if (codeSeen.has(code)) bad("employeeCode", `Same employee ID as line ${codeSeen.get(code)}.`);
      else if (ctx.existingCodes.has(code)) bad("employeeCode", `${code} is already used in the portal.`);
      if (!codeSeen.has(code)) codeSeen.set(code, rec.line);
    }

    const designation = clean(v.title);
    if (ok("title") && (designation.length < 2 || designation.length > 120)) bad("title", designation ? "Use 2 to 120 characters for the job title." : "Enter the job title.");
    const department = clean(v.department);
    if (ok("department") && (department.length < 2 || department.length > 80)) bad("department", department ? "Use 2 to 80 characters for the department." : "Enter the department.");

    // Teams
    const teams: string[] = [];
    if (ok("teams")) {
      const names = (v.teams ?? "")
        .split(/[;|,]/)
        .map((t) => clean(t))
        .filter(Boolean);
      if (names.length > 10) bad("teams", "Put at most 10 teams on one person.");
      for (const name of names) {
        const hit = ctx.teams.get(name.toLowerCase());
        if (hit) {
          if (!teams.includes(hit.name)) teams.push(hit.name);
          continue;
        }
        if (name.length < 2 || name.length > 60) {
          bad("teams", `"${name}" is not a team name (use 2 to 60 characters).`);
          continue;
        }
        if (!ctx.createMissingTeams) {
          bad("teams", `There is no team called "${name}". Add it in Teams first, or let the import create it.`);
          continue;
        }
        const key = name.toLowerCase();
        if (!teamsToCreate.has(key)) teamsToCreate.set(key, name);
        const stored = teamsToCreate.get(key)!;
        if (!teams.includes(stored)) teams.push(stored);
      }
    }

    // Manager
    const managerEmail = normalizeRosterEmail(v.managerEmail ?? "") || null;
    if (managerEmail && ok("managerEmail")) {
      if (!EMAIL_RE.test(managerEmail)) bad("managerEmail", `"${managerEmail}" is not an email address.`);
      else if (managerEmail === workEmail) bad("managerEmail", "Someone cannot report to themselves.");
      else if (!ctx.managers.has(managerEmail) && !workSeen.has(managerEmail)) bad("managerEmail", "No one in the portal or in this file has this email. Add the manager first, or add them to this file.");
    }

    // Role
    const role = ok("role") ? parseRole(v.role ?? "") : null;
    if (ok("role")) {
      if (!role) bad("role", `"${clean(v.role)}" is not a role. Use ${ROLES.map(roleLabel).join(", ")}.`);
      else if (!ctx.assignableRoles.includes(role)) bad("role", `You cannot give the ${roleLabel(role)} role. Ask a Super Admin.`);
    }

    const dateOfJoining = ok("startDate") ? parseStartDate(v.startDate ?? "") : null;
    if (ok("startDate") && !dateOfJoining) bad("startDate", clean(v.startDate) ? `"${clean(v.startDate)}" is not a date. Use YYYY-MM-DD, for example 2026-01-15.` : "Enter the start date.");

    const employmentType = ok("employmentType") ? parseEmploymentType(v.employmentType ?? "") : null;
    if (ok("employmentType") && !employmentType) bad("employmentType", `"${clean(v.employmentType)}" is not an employment type. Use Full time, Part time, Contractor or Intern.`);

    const workLocation = ok("location") ? parseLocation(v.location ?? "") : null;
    if (ok("location") && !workLocation) bad("location", `"${clean(v.location)}" is not a location. Use Remote, Office or Hybrid.`);

    const timezone = ok("timezone") ? parseTimeZone(v.timezone ?? "", ctx.defaultTimezone) : null;
    if (ok("timezone") && !timezone) bad("timezone", `"${clean(v.timezone)}" is not a time zone. Use a name like America/New_York or Europe/London.`);

    let salaryUsd: string | null = null;
    const rawSalary = clean(v.salaryUsd);
    if (rawSalary && ok("salaryUsd")) {
      salaryUsd = parseUsd(rawSalary);
      if (!salaryUsd) bad("salaryUsd", `"${rawSalary}" is not a monthly amount. Use a number like 1000 or 1,250.50 (in the company's base currency).`);
      else if (!ctx.canSetSalary) {
        warnings.push({ field: "salaryUsd", message: "The salary is not saved: only a Super Admin adds salaries." });
        salaryUsd = null;
      }
    }

    const person: RosterPerson | null =
      errors.length === 0
        ? {
            employeeCode: code,
            firstName,
            lastName,
            workName,
            workEmail,
            alternateEmail,
            designation,
            department,
            teams,
            managerEmail,
            role: role!,
            dateOfJoining: dateOfJoining!,
            employmentType: employmentType!,
            workLocation: workLocation!,
            timezone: timezone!,
            salaryUsd,
          }
        : null;
    return { line: rec.line, values: v, person, errors, warnings };
  });

  // A manager in the file must import cleanly too, and reporting lines in the file cannot loop.
  const byEmail = new Map(rows.filter((r) => r.person).map((r) => [r.person!.workEmail, r]));
  for (const r of rows) {
    const m = r.person?.managerEmail;
    if (!r.person || !m || ctx.managers.has(m)) continue;
    const mgrRow = rows.find((x) => normalizeRosterEmail(x.values.workEmail ?? "") === m);
    if (mgrRow && !mgrRow.person) {
      r.errors.push({ field: "managerEmail", message: `The manager on line ${mgrRow.line} has problems. Fix that line first.` });
      r.person = null;
    }
  }
  for (const r of rows) {
    if (!r.person) continue;
    const seen = new Set<string>([r.person.workEmail]);
    let cur = r.person.managerEmail;
    while (cur && !ctx.managers.has(cur)) {
      if (seen.has(cur)) {
        r.errors.push({ field: "managerEmail", message: "These people report to each other in a loop. Change one manager." });
        r.person = null;
        break;
      }
      seen.add(cur);
      cur = byEmail.get(cur)?.person?.managerEmail ?? null;
    }
  }

  const valid = rows.filter((r) => r.person).length;
  const invalid = rows.length - valid;
  // Only teams that a valid row will actually create.
  const used = new Set(rows.flatMap((r) => r.person?.teams ?? []).map((t) => t.toLowerCase()));
  const create = [...teamsToCreate.entries()].filter(([k]) => used.has(k)).map(([, name]) => name);
  const led = new Set(rows.flatMap((r) => (r.person && leadsMainTeam(r.person) ? [r.person.teams[0]!.toLowerCase()] : [])));
  return {
    fileErrors: table.fileErrors,
    ignoredColumns: table.ignored,
    rows,
    valid,
    invalid,
    teamsToCreate: create,
    teamsWithoutLead: create.filter((name) => !led.has(name.toLowerCase())),
    ready: table.fileErrors.length === 0 && invalid === 0 && valid > 0,
  };
}

/** Team Leads and Managers lead their main team (the first team on their row) when they are created. */
export function leadsMainTeam(p: Pick<RosterPerson, "role" | "teams">): boolean {
  return (p.role === "team_lead" || p.role === "manager") && p.teams.length > 0;
}

/** Managers before the people who report to them (rows from one valid preview). */
export function orderForCreate(people: RosterPerson[]): RosterPerson[] {
  const inFile = new Map(people.map((p) => [p.workEmail, p]));
  const out: RosterPerson[] = [];
  const placed = new Set<string>();
  const visit = (p: RosterPerson, depth: number) => {
    if (placed.has(p.workEmail) || depth > people.length) return;
    const mgr = p.managerEmail ? inFile.get(p.managerEmail) : undefined;
    if (mgr) visit(mgr, depth + 1);
    placed.add(p.workEmail);
    out.push(p);
  };
  for (const p of people) visit(p, 0);
  return out;
}

// ------------------------------------------------------------------ files we hand out

/** The example person used in the column help and the Excel template's Example sheet (never imported). */
export const EXAMPLE_PERSON = { first: "leah", last: "fischer", emailUser: "leah" } as const;

/** One example row, for the Excel template's separate Example sheet and the column help. */
export function rosterExampleRow(domain = "example.com"): string[] {
  return ROSTER_COLUMNS.map((c) => (c.key === "workEmail" ? `${EXAMPLE_PERSON.emailUser}@${domain}` : c.key === "managerEmail" ? "" : c.example));
}

/**
 * The CSV template: the headings only. An example row in the file people fill in is how sample people
 * end up imported as real ones; the column help on the import page shows an example instead.
 */
export function rosterTemplateCsv(): string {
  return toCsvText([ROSTER_COLUMNS.map((c) => c.header)]);
}

/** The problems as a CSV the importer can open next to their file (every cell formula-safe). */
export function rosterProblemsCsv(preview: RosterPreview): string {
  const lines: (string | number)[][] = [["Line", "Column", "Problem"]];
  for (const e of preview.fileErrors) lines.push(["", "", e]);
  for (const r of preview.rows) for (const e of r.errors) lines.push([r.line, e.field === "row" ? "" : COLUMN_LABEL[e.field], e.message]);
  return toCsvText(lines);
}
