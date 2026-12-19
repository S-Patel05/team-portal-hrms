/**
 * Legal-name canary (BUILD-CONTRACT §9), the people-name twin of `pricing-canary.ts`.
 *
 * Seed a person whose LEGAL name is a distinctive sentinel and who works under a WORK name,
 * exercise every client-facing / non-HR egress path (exports, share pages, demos,
 * proposals, specs, AI prompts and context, email display names, directory, mentions),
 * then assert the legal name is absent with `expectNoLegalNameLeak(output, where)`.
 *
 * Wave-2 integrators: add a case per new egress path in
 * `tests/integration/legal-name-canary.db.test.ts` (or call these helpers from the
 * module's own tests). Payroll/HR outputs are the positive control: they MUST contain it.
 */
export const LEGAL_NAME_CANARY = {
  firstName: "Qyzandra",
  lastName: "Vellacourt-Oxby",
  workName: "Casey W",
} as const;

export const LEGAL_NAME_CANARY_FULL = `${LEGAL_NAME_CANARY.firstName} ${LEGAL_NAME_CANARY.lastName}`;
export const LEGAL_NAME_CANARY_PATTERNS = [/Qyzandra/i, /Vellacourt/i, /Oxby/i];

/**
 * Long base64 runs (embedded images, fonts, screenshots) are removed before matching: the
 * patterns are case-insensitive, so a random run like "...8OxbY..." would otherwise be a false
 * hit (seen on demo previews). A real leak is a name in text, never inside such a run.
 */
const BASE64_RUN = /[A-Za-z0-9+/]{60,}={0,2}/g;

export function findLegalNameLeak(output: unknown): string | null {
  const raw = typeof output === "string" ? output : JSON.stringify(output, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  const text = (raw ?? "").replace(BASE64_RUN, "");
  const hit = LEGAL_NAME_CANARY_PATTERNS.find((p) => p.test(text));
  return hit ? hit.source : null;
}

export function expectNoLegalNameLeak(output: unknown, where = "output") {
  const leak = findLegalNameLeak(output);
  if (leak) throw new Error(`Legal-name canary leaked into ${where} (matched /${leak}/)`);
}

/** Positive control for payroll/HR outputs, which must carry the legal name. */
export function expectLegalName(output: unknown, where = "output") {
  if (!findLegalNameLeak(output)) throw new Error(`Expected the legal name in ${where}`);
}

/**
 * Insert an active employee working under the canary pseudonym (call after `createTestDb`).
 * Returns the employee row (with its Better Auth user id).
 */
export async function makeCanaryEmployee(opts: { role?: import("@/platform/authz/permissions").Role; workEmail?: string } = {}) {
  const { makeEmployee } = await import("./fixtures");
  const { db } = await import("@/platform/db/client");
  const { employees } = await import("@/modules/org/schema");
  const { users } = await import("@/modules/identity/schema");
  const { eq } = await import("drizzle-orm");
  const e = await makeEmployee({ role: opts.role ?? "employee", name: LEGAL_NAME_CANARY.workName });
  const [row] = await db
    .update(employees)
    .set({
      firstName: LEGAL_NAME_CANARY.firstName,
      lastName: LEGAL_NAME_CANARY.lastName,
      workName: LEGAL_NAME_CANARY.workName,
      displayName: LEGAL_NAME_CANARY.workName,
      bankAccountTitle: LEGAL_NAME_CANARY_FULL,
      ...(opts.workEmail ? { workEmail: opts.workEmail } : {}),
    })
    .where(eq(employees.id, e.id))
    .returning();
  if (opts.workEmail && e.userId) await db.update(users).set({ email: opts.workEmail }).where(eq(users.id, e.userId));
  return { ...row, userId: e.userId };
}
