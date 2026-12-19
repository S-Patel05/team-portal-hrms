/**
 * Identity: Better Auth tables (login identities only — the business identity is
 * `org.employees`, linked 1:1 via `employees.user_id`) plus sign-in attempt log.
 * Better Auth field names are mapped in `src/platform/auth/server.ts`.
 */
import { boolean, index, pgTable, text, uuid, uniqueIndex } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz, updatedAt } from "../../platform/db/columns";

export const users = pgTable("users", {
  id: pk(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: pk(),
    expiresAt: tstz("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const accounts = pgTable(
  "accounts",
  {
    id: pk(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: tstz("access_token_expires_at"),
    refreshTokenExpiresAt: tstz("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("accounts_user_idx").on(t.userId), uniqueIndex("accounts_provider_account_uq").on(t.providerId, t.accountId)],
);

export const verifications = pgTable("verifications", {
  id: pk(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: tstz("expires_at").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Every sign-in decision (AUTH-04): allowed and denied, with the reason code. */
export const signInAttempts = pgTable(
  "sign_in_attempts",
  {
    id: pk(),
    email: text("email"),
    googleSub: text("google_sub"),
    hostedDomain: text("hosted_domain"),
    emailVerified: boolean("email_verified"),
    method: text("method").notNull(), // google | dev
    outcome: text("outcome").notNull(), // allowed | denied
    reason: text("reason").notNull(),
    employeeId: uuid("employee_id"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [index("sign_in_attempts_created_idx").on(t.createdAt)],
);
