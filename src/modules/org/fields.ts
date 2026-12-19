/**
 * Org field vocabulary shared by services, actions and UI. CLIENT-SAFE (no server imports).
 */
import { z } from "zod";

export const EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "intern"] as const;
export const WORK_LOCATIONS = ["remote", "office", "hybrid"] as const;
export const PAYMENT_MODES = ["bank_transfer", "wise", "cash", "cheque", "other"] as const;
export const DOCUMENT_KINDS = ["contract", "id", "nda", "offer_letter", "tax", "certificate", "other"] as const;
export const CHECKLIST_OWNERS = ["employee", "manager", "people_team", "it"] as const;
export const CHECKLIST_ACTIONS = ["none", "deactivate_account", "asset_return", "revoke_alternate_emails"] as const;

export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export type WorkLocation = (typeof WORK_LOCATIONS)[number];
export type PaymentMode = (typeof PAYMENT_MODES)[number];
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export type ChecklistOwner = (typeof CHECKLIST_OWNERS)[number];
export type ChecklistAction = (typeof CHECKLIST_ACTIONS)[number];

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  full_time: "Full time",
  part_time: "Part time",
  contract: "Contractor",
  intern: "Intern",
};
export const WORK_LOCATION_LABELS: Record<WorkLocation, string> = { remote: "Remote", office: "Office", hybrid: "Hybrid" };
export const PAYMENT_MODE_LABELS: Record<PaymentMode, string> = {
  bank_transfer: "Bank transfer",
  wise: "Wise",
  cash: "Cash",
  cheque: "Cheque",
  other: "Other",
};
export const DOCUMENT_KIND_LABELS: Record<DocumentKind, string> = {
  contract: "Contract",
  id: "Identity document",
  nda: "NDA",
  offer_letter: "Offer letter",
  tax: "Tax form",
  certificate: "Certificate",
  other: "Other",
};
export const CHECKLIST_OWNER_LABELS: Record<ChecklistOwner, string> = {
  employee: "Employee",
  manager: "Reporting manager",
  people_team: "People team",
  it: "IT",
};
export const CHECKLIST_ACTION_LABELS: Record<ChecklistAction, string> = {
  none: "Manual task",
  deactivate_account: "Deactivates portal access",
  asset_return: "Marks the asset returned",
  revoke_alternate_emails: "Revokes alternate sign-in emails",
};

export const WEEKDAYS: { iso: number; short: string; long: string }[] = [
  { iso: 1, short: "Mon", long: "Monday" },
  { iso: 2, short: "Tue", long: "Tuesday" },
  { iso: 3, short: "Wed", long: "Wednesday" },
  { iso: 4, short: "Thu", long: "Thursday" },
  { iso: 5, short: "Fri", long: "Friday" },
  { iso: 6, short: "Sat", long: "Saturday" },
  { iso: 7, short: "Sun", long: "Sunday" },
];

/** [1,2,3,4,5] → "Mon–Fri"; [1,3,5] → "Mon, Wed, Fri". */
export function formatWorkDays(days: number[] | null | undefined): string {
  const sorted = [...new Set(days ?? [])].sort((a, b) => a - b);
  if (sorted.length === 0) return "No working days";
  if (sorted.length === 7) return "Every day";
  const short = (d: number) => WEEKDAYS[d - 1]?.short ?? String(d);
  const contiguous = sorted.every((d, i) => i === 0 || d === sorted[i - 1] + 1);
  if (contiguous && sorted.length > 2) return `${short(sorted[0])}–${short(sorted[sorted.length - 1])}`;
  return sorted.map(short).join(", ");
}

/** "14:00" → "2:00 PM". */
export function formatClock(hhmm: string | null | undefined): string {
  if (!hhmm) return "—";
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${suffix}`;
}

/**
 * "9:00 AM – 6:00 PM EST, Mon–Fri" for an attendance shift (the source of truth for working
 * hours). `zoneLabel` is the anchor zone's abbreviation (server: `zoneAbbreviation`).
 */
export function formatShiftHours(h: { start: string; end: string; days: number[] }, zoneLabel: string): string {
  return `${formatClock(h.start)} – ${formatClock(h.end)} ${zoneLabel}, ${formatWorkDays(h.days)}`;
}

/** Time zones offered in pickers (any IANA zone is accepted by the API; these are the common ones). */
export const TIMEZONE_OPTIONS: { value: string; label: string }[] = [
  { value: "America/New_York", label: "US Eastern (America/New_York)" },
  { value: "America/Chicago", label: "US Central (America/Chicago)" },
  { value: "America/Denver", label: "US Mountain (America/Denver)" },
  { value: "America/Los_Angeles", label: "US Pacific (America/Los_Angeles)" },
  { value: "America/Toronto", label: "Canada Eastern (America/Toronto)" },
  { value: "America/Mexico_City", label: "Mexico (America/Mexico_City)" },
  { value: "America/Sao_Paulo", label: "Brazil (America/Sao_Paulo)" },
  { value: "Europe/London", label: "United Kingdom (Europe/London)" },
  { value: "Europe/Berlin", label: "Central Europe (Europe/Berlin)" },
  { value: "Europe/Paris", label: "France (Europe/Paris)" },
  { value: "Europe/Madrid", label: "Spain (Europe/Madrid)" },
  { value: "Africa/Lagos", label: "West Africa (Africa/Lagos)" },
  { value: "Africa/Nairobi", label: "East Africa (Africa/Nairobi)" },
  { value: "Africa/Johannesburg", label: "South Africa (Africa/Johannesburg)" },
  { value: "Asia/Dubai", label: "Gulf (Asia/Dubai)" },
  { value: "Asia/Karachi", label: "Pakistan (Asia/Karachi)" },
  { value: "Asia/Kolkata", label: "India (Asia/Kolkata)" },
  { value: "Asia/Dhaka", label: "Bangladesh (Asia/Dhaka)" },
  { value: "Asia/Manila", label: "Philippines (Asia/Manila)" },
  { value: "Asia/Singapore", label: "Singapore (Asia/Singapore)" },
  { value: "Asia/Tokyo", label: "Japan (Asia/Tokyo)" },
  { value: "Australia/Sydney", label: "Australia Eastern (Australia/Sydney)" },
  { value: "Pacific/Auckland", label: "New Zealand (Pacific/Auckland)" },
  { value: "UTC", label: "UTC" },
];

/** Profile fields an admin may mark as self-editable (ORG-06). */
export const SELF_EDITABLE_FIELD_KEYS = [
  "phone",
  "personalEmail",
  "address",
  "city",
  "country",
  "emergencyContactName",
  "emergencyContactPhone",
  "emergencyContactRelation",
  "bio",
  "pronouns",
  "dateOfBirth",
  "timezone",
  "workName",
] as const;
export type SelfEditableField = (typeof SELF_EDITABLE_FIELD_KEYS)[number];

/** Fields an employee may ask the People team to change through an approval (when not self-editable). */
export const REQUESTABLE_FIELD_KEYS = [
  "firstName",
  "lastName",
  "workName",
  "dateOfBirth",
  "city",
  "country",
  "timezone",
  "designation",
  "department",
  "address",
  "phone",
  "personalEmail",
] as const;
export type RequestableField = (typeof REQUESTABLE_FIELD_KEYS)[number];

export const FIELD_LABELS: Record<string, string> = {
  firstName: "Legal first name",
  lastName: "Legal last name",
  workName: "Work name",
  displayName: "Display name",
  workEmail: "Work email",
  personalEmail: "Personal email",
  phone: "Phone",
  designation: "Job title",
  department: "Department",
  employmentType: "Employment type",
  workLocation: "Work location",
  city: "City",
  country: "Country",
  dateOfJoining: "Start date",
  dateOfBirth: "Date of birth",
  timezone: "Time zone",
  reportingManagerId: "Reports to",
  address: "Address",
  emergencyContactName: "Emergency contact",
  emergencyContactPhone: "Emergency phone",
  emergencyContactRelation: "Relationship",
  bio: "About",
  pronouns: "Pronouns",
};

const trimmedOrNull = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour time, e.g. 09:00");

export const timeZoneSchema = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, "Unknown time zone");

/** Personal + contact fields (self-editable subset is enforced in the service). */
export const profileFieldsSchema = z.object({
  /** Work name / pseudonym ("Ravi M"). Empty = work under the legal name. Display name is derived. */
  workName: z
    .string()
    .trim()
    .max(80)
    .refine((v) => v === "" || v.length >= 2, "Use at least 2 characters, or leave it blank")
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  personalEmail: z
    .union([z.literal(""), z.string().trim().toLowerCase().email("Enter a valid email")])
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  phone: trimmedOrNull(40),
  address: trimmedOrNull(300),
  city: trimmedOrNull(80),
  country: trimmedOrNull(80),
  emergencyContactName: trimmedOrNull(120),
  emergencyContactPhone: trimmedOrNull(40),
  emergencyContactRelation: trimmedOrNull(60),
  bio: trimmedOrNull(600),
  pronouns: trimmedOrNull(30),
  dateOfBirth: z
    .union([z.literal(""), isoDate])
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  timezone: timeZoneSchema.optional(),
});
export type ProfileFieldsInput = z.input<typeof profileFieldsSchema>;

/** Admin-editable employee record (ORG-01). */
export const employeeRecordSchema = profileFieldsSchema.extend({
  /** LEGAL name, exactly as on the CNIC/passport (salary slips, payroll, contracts). */
  firstName: z.string().trim().min(1, "Enter the legal first name").max(60),
  lastName: z.string().trim().min(1, "Enter the legal last name").max(60),
  /** Set true when the People team has checked the legal name against the ID document. */
  legalNameVerified: z.boolean().optional(),
  workEmail: z.string().trim().toLowerCase().email("Enter a valid work email"),
  designation: z.string().trim().min(2, "Enter a job title").max(120),
  department: z.string().trim().min(2, "Enter a department").max(80),
  employmentType: z.enum(EMPLOYMENT_TYPES),
  workLocation: z.enum(WORK_LOCATIONS),
  dateOfJoining: isoDate,
  timezone: timeZoneSchema,
  reportingManagerId: z.string().uuid().nullable().optional(),
});
export type EmployeeRecordInput = z.input<typeof employeeRecordSchema>;

export const workScheduleSchema = z
  .object({
    startTime: hhmm,
    endTime: hhmm,
    workDays: z.array(z.number().int().min(1).max(7)).min(1, "Pick at least one working day").max(7),
    note: trimmedOrNull(200),
  })
  .refine((s) => s.startTime !== s.endTime, { message: "Start and end cannot be the same", path: ["endTime"] });
export type WorkScheduleInput = z.input<typeof workScheduleSchema>;

export const createEmployeeSchema = employeeRecordSchema.extend({
  role: z.enum(["super_admin", "admin", "manager", "team_lead", "employee"]).default("employee"),
  primaryTeamId: z.string().uuid().nullable().optional(),
  schedule: workScheduleSchema.optional(),
  startOnboarding: z.boolean().default(true),
  onboardingTemplateId: z.string().uuid().nullable().optional(),
  /** Keep an existing numbering (roster import). Empty = the next free EMP-### code. */
  employeeCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^EMP-\d{3,6}$/, "Use the format EMP-012")
    .nullable()
    .optional(),
});
export type CreateEmployeeInput = z.input<typeof createEmployeeSchema>;

// ------------------------------------------------------------------ payout validation (ORG-09)

/** Strip spaces/dashes and uppercase. */
export function normalizeAccountNumber(raw: string): string {
  return raw.replace(/[\s-]+/g, "").toUpperCase();
}

/** ISO 13616 mod-97 check. */
export function isValidIban(raw: string): boolean {
  const iban = normalizeAccountNumber(raw);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  if (iban.startsWith("PK") && !/^PK\d{2}[A-Z]{4}[A-Z0-9]{16}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const digits = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of digits) remainder = (remainder * 10 + Number(d)) % 97;
  }
  return remainder === 1;
}

/** Accept a valid IBAN, or a plain account number of 6–24 digits. Returns an error message or null. */
export function accountNumberProblem(raw: string): string | null {
  const v = normalizeAccountNumber(raw);
  if (!v) return "Enter the account number or IBAN.";
  if (/^[A-Z]{2}\d{2}/.test(v)) return isValidIban(v) ? null : "That IBAN doesn’t pass its checksum. Check for a typo.";
  if (/^\d{6,24}$/.test(v)) return null;
  return "Use an IBAN (e.g. PK36MEZN…) or a 6–24 digit account number.";
}

export const payoutSchema = z
  .object({
    paymentMode: z.enum(PAYMENT_MODES),
    bankName: trimmedOrNull(80),
    bankAccountTitle: trimmedOrNull(120),
    /** Omit (or empty) to keep the stored number. */
    accountNumber: z.string().trim().max(40).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.accountNumber) {
      const problem = accountNumberProblem(v.accountNumber);
      if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["accountNumber"] });
    }
    if (v.paymentMode === "bank_transfer" && !v.bankName) ctx.addIssue({ code: "custom", message: "Enter the bank name", path: ["bankName"] });
  });
export type PayoutInput = z.input<typeof payoutSchema>;

export function maskedAccount(last4: string | null | undefined): string {
  return last4 ? `•••• ${last4}` : "Not on file";
}
