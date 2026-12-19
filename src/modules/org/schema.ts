/**
 * Org base tables (Foundation). PEOPLE extends this module (additional columns/tables are
 * fine; do not rename existing columns — every module references them).
 */
import { sql } from "drizzle-orm";
import { boolean, date, index, integer, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { createdAt, currency, pk, tstz, updatedAt } from "../../platform/db/columns";
import { users } from "../identity/schema";

export const roleEnum = pgEnum("role", ["super_admin", "admin", "manager", "team_lead", "employee"]);
export const employeeStatusEnum = pgEnum("employee_status", ["active", "inactive", "archived"]);
export const employmentTypeEnum = pgEnum("employment_type", ["full_time", "part_time", "contract", "intern"]);
export const workLocationEnum = pgEnum("work_location", ["remote", "office", "hybrid"]);
export const paymentModeEnum = pgEnum("payment_mode", ["bank_transfer", "wise", "cash", "cheque", "other"]);

/** Encrypted value envelope (see platform/crypto). */
export type EncryptedJson = {
  v: 1;
  alg: string;
  kid: string;
  iv: string;
  tag: string;
  ct: string;
  wdek: string;
};

export const employees = pgTable(
  "employees",
  {
    id: pk(),
    userId: uuid("user_id")
      .unique()
      .references(() => users.id, { onDelete: "set null" }),
    employeeCode: text("employee_code").notNull().unique(), // EMP-002
    /** LEGAL first name, exactly as on the CNIC/passport (payroll + HR only; see org/names.ts). */
    firstName: text("first_name").notNull(),
    /** LEGAL last name, exactly as on the CNIC/passport. */
    lastName: text("last_name").notNull(),
    /** Work name / pseudonym ("Ravi M"); null = works under the legal name. */
    workName: text("work_name"),
    /** Derived, never edited directly: work name if set, else legal full name (`deriveDisplayName`). */
    displayName: text("display_name").notNull(),
    /** Set when the legal name is a placeholder (e.g. bootstrap from the Google profile) the People team must verify. */
    legalNameNeedsReview: boolean("legal_name_needs_review").notNull().default(false),
    workEmail: text("work_email").notNull().unique(), // lowercase
    personalEmail: text("personal_email"),
    phone: text("phone"),
    designation: text("designation").notNull(), // job title on the salary slip
    department: text("department").notNull(),
    employmentType: employmentTypeEnum("employment_type").notNull().default("full_time"),
    workLocation: workLocationEnum("work_location").notNull().default("remote"),
    city: text("city"),
    country: text("country"),
    dateOfJoining: date("date_of_joining", { mode: "string" }).notNull(),
    dateOfBirth: date("date_of_birth", { mode: "string" }),
    timezone: text("timezone").notNull().default("America/New_York"),
    reportingManagerId: uuid("reporting_manager_id").references((): AnyPgColumn => employees.id, { onDelete: "set null" }),
    role: roleEnum("role").notNull().default("employee"),
    status: employeeStatusEnum("status").notNull().default("active"),
    deactivatedAt: tstz("deactivated_at"),
    archivedAt: tstz("archived_at"),
    // contact / emergency (ORG-01)
    address: text("address"),
    emergencyContactName: text("emergency_contact_name"),
    emergencyContactPhone: text("emergency_contact_phone"),
    emergencyContactRelation: text("emergency_contact_relation"),
    // payout (ORG-09): encrypted, masked everywhere except decryption in the worker
    paymentMode: paymentModeEnum("payment_mode").notNull().default("bank_transfer"),
    payCurrency: currency("pay_currency").notNull().default("USD"),
    bankName: text("bank_name"),
    bankAccountTitle: text("bank_account_title"),
    bankAccountEnc: jsonb("bank_account_enc").$type<EncryptedJson>(),
    bankAccountLast4: text("bank_account_last4"),
    // profile
    photoFileId: uuid("photo_file_id"),
    bio: text("bio"),
    pronouns: text("pronouns"),
    // notifications
    quietHoursStart: text("quiet_hours_start").default("21:00"),
    quietHoursEnd: text("quiet_hours_end").default("08:00"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("employees_status_idx").on(t.status),
    index("employees_manager_idx").on(t.reportingManagerId),
  ],
);

/** Alternate (non-domain) Google accounts admitted for an employee (AUTH-03). */
export const allowedEmails = pgTable(
  "allowed_emails",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    email: text("email").notNull(), // normalized (see normalizeEmail)
    note: text("note"),
    googleSub: text("google_sub").unique(), // bound on first successful sign-in
    boundAt: tstz("bound_at"),
    addedBy: uuid("added_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    revokedAt: tstz("revoked_at"),
    revokedBy: uuid("revoked_by").references(() => employees.id, { onDelete: "set null" }),
  },
  (t) => [uniqueIndex("allowed_emails_active_email_uq").on(t.email).where(sql`${t.revokedAt} IS NULL`)],
);

export const teamTypes = pgTable("team_types", {
  id: pk(),
  name: text("name").notNull().unique(),
  slug: text("slug").notNull().unique(),
  description: text("description"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const teams = pgTable("teams", {
  id: pk(),
  name: text("name").notNull().unique(),
  slug: text("slug").notNull().unique(),
  teamTypeId: uuid("team_type_id")
    .notNull()
    .references(() => teamTypes.id, { onDelete: "restrict" }),
  description: text("description"),
  archivedAt: tstz("archived_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const teamMemberships = pgTable(
  "team_memberships",
  {
    id: pk(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    isPrimary: boolean("is_primary").notNull().default(false),
    isLead: boolean("is_lead").notNull().default(false),
    joinedAt: tstz("joined_at").notNull().defaultNow(),
    leftAt: tstz("left_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("team_memberships_active_uq").on(t.teamId, t.employeeId).where(sql`${t.leftAt} IS NULL`),
    uniqueIndex("team_memberships_one_primary_uq").on(t.employeeId).where(sql`${t.isPrimary} AND ${t.leftAt} IS NULL`),
    index("team_memberships_employee_idx").on(t.employeeId),
  ],
);

// ---------------------------------------------------------------------------------------
// PEOPLE extensions (ORG-01, ORG-06..09). Additive only.
// ---------------------------------------------------------------------------------------

/** Work schedule + offboarding dates beside the employee row (ORG-01). */
export const employeeWorkSchedules = pgTable("employee_work_schedules", {
  employeeId: uuid("employee_id")
    .primaryKey()
    .references(() => employees.id, { onDelete: "cascade" }),
  /** Local start/end in the employee's timezone ("09:00"). */
  startTime: text("start_time").notNull().default("09:00"),
  endTime: text("end_time").notNull().default("18:00"),
  /** ISO weekdays worked (1 = Monday). */
  workDays: jsonb("work_days").$type<number[]>().notNull().default([1, 2, 3, 4, 5]),
  note: text("note"),
  lastWorkingDate: date("last_working_date", { mode: "string" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const documentKindEnum = pgEnum("employee_document_kind", ["contract", "id", "nda", "offer_letter", "tax", "certificate", "other"]);

/** Documents attached to an employee (ORG-07). Files use ownerKind "employee.document", ownerId = employee id. */
export const employeeDocuments = pgTable(
  "employee_documents",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    fileId: uuid("file_id").notNull(),
    kind: documentKindEnum("kind").notNull().default("other"),
    title: text("title").notNull(),
    note: text("note"),
    expiresOn: date("expires_on", { mode: "string" }),
    uploadedBy: uuid("uploaded_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    removedAt: tstz("removed_at"),
    removedBy: uuid("removed_by").references(() => employees.id, { onDelete: "set null" }),
  },
  (t) => [index("employee_documents_employee_idx").on(t.employeeId)],
);

/** Company assets issued to an employee; offboarding creates one "return" item per open asset (ORG-08). */
export const employeeAssets = pgTable(
  "employee_assets",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    assetTag: text("asset_tag"),
    serialNumber: text("serial_number"),
    issuedOn: date("issued_on", { mode: "string" }).notNull(),
    returnedOn: date("returned_on", { mode: "string" }),
    condition: text("condition"),
    issuedBy: uuid("issued_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("employee_assets_employee_idx").on(t.employeeId)],
);

export const checklistKindEnum = pgEnum("checklist_kind", ["onboarding", "offboarding"]);
export const checklistOwnerEnum = pgEnum("checklist_item_owner", ["employee", "manager", "people_team", "it"]);
/** Mechanical items the system performs when completed (PITFALLS A4). */
export const checklistActionEnum = pgEnum("checklist_item_action", ["none", "deactivate_account", "asset_return", "revoke_alternate_emails"]);

export const checklistTemplates = pgTable("checklist_templates", {
  id: pk(),
  kind: checklistKindEnum("kind").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  isDefault: boolean("is_default").notNull().default(false),
  archivedAt: tstz("archived_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const checklistTemplateItems = pgTable(
  "checklist_template_items",
  {
    id: pk(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => checklistTemplates.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    owner: checklistOwnerEnum("owner").notNull().default("people_team"),
    /** Due date = anchor date (start date / last working day) + offset days. */
    dueOffsetDays: integer("due_offset_days").notNull().default(0),
    action: checklistActionEnum("action").notNull().default("none"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("checklist_template_items_tpl_idx").on(t.templateId)],
);

export const employeeChecklists = pgTable(
  "employee_checklists",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    kind: checklistKindEnum("kind").notNull(),
    templateId: uuid("template_id").references(() => checklistTemplates.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    anchorDate: date("anchor_date", { mode: "string" }).notNull(),
    status: text("status").$type<"open" | "completed" | "cancelled">().notNull().default("open"),
    startedBy: uuid("started_by").references(() => employees.id, { onDelete: "set null" }),
    startedAt: createdAt(),
    completedAt: tstz("completed_at"),
    cancelledAt: tstz("cancelled_at"),
    note: text("note"),
  },
  (t) => [
    index("employee_checklists_employee_idx").on(t.employeeId),
    uniqueIndex("employee_checklists_open_uq").on(t.employeeId, t.kind).where(sql`${t.status} = 'open'`),
  ],
);

export const employeeChecklistItems = pgTable(
  "employee_checklist_items",
  {
    id: pk(),
    checklistId: uuid("checklist_id")
      .notNull()
      .references(() => employeeChecklists.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    ownerId: uuid("owner_id").references(() => employees.id, { onDelete: "set null" }),
    ownerLabel: text("owner_label").notNull(),
    dueDate: date("due_date", { mode: "string" }),
    action: checklistActionEnum("action").notNull().default("none"),
    assetId: uuid("asset_id").references(() => employeeAssets.id, { onDelete: "set null" }),
    sortOrder: integer("sort_order").notNull().default(0),
    completedAt: tstz("completed_at"),
    completedBy: uuid("completed_by").references(() => employees.id, { onDelete: "set null" }),
    note: text("note"),
  },
  (t) => [index("employee_checklist_items_checklist_idx").on(t.checklistId), index("employee_checklist_items_owner_idx").on(t.ownerId)],
);

/**
 * Payout-detail reveal requests (ORG-09). The web process cannot decrypt, so a reveal is a
 * worker round trip: the browser sends an ephemeral ECDH P-256 public key, the worker
 * decrypts the account number and re-encrypts it to that key. The web process never sees
 * plaintext; the ciphertext is handed to the browser once and then wiped.
 */
export const payoutRevealRequests = pgTable(
  "payout_reveal_requests",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    /** base64 raw uncompressed P-256 point from the browser. */
    clientPublicKey: text("client_public_key").notNull(),
    status: text("status").$type<"pending" | "ready" | "consumed" | "failed" | "expired">().notNull().default("pending"),
    result: jsonb("result").$type<{ epk: string; iv: string; ct: string } | null>(),
    error: text("error"),
    createdAt: createdAt(),
    expiresAt: tstz("expires_at").notNull(),
    completedAt: tstz("completed_at"),
  },
  (t) => [index("payout_reveal_requests_requester_idx").on(t.requestedBy, t.createdAt)],
);
