/**
 * HTTP status codes over representative routes, against a RUNNING app on a seeded database.
 *
 *   HTTP_BASE_URL=http://localhost:3000 DATABASE_URL=… BETTER_AUTH_SECRET=<the server's> pnpm test:http
 *
 * Skipped unless HTTP_BASE_URL is set (the server needs DEV_LOGIN=1 outside production; the
 * signed-file case needs the server's BETTER_AUTH_SECRET). Guards the rule in
 * tests/unit/route-status.test.ts: access and existence are decided before the response
 * streams, so a refused or missing resource is a real 403/404, never a 200 carrying the
 * error screen.
 */
import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, isNotNull, ne } from "drizzle-orm";

const BASE = process.env.HTTP_BASE_URL?.replace(/\/$/, "");

type Db = typeof import("@/platform/db/client");
let dbm: Db;
const ids = {} as {
  employee: string; // EMP-007, plain employee
  admin: string; // EMP-005, Admin without pricing.view
  manager: string; // EMP-003, Manager (pricing.view; no finance since FINX-01)
  superAdmin: string; // EMP-002, Ravi M (Super Admin: finance and payroll)
  slipOwner: string; // an employee with a rendered slip
  slipFile: string;
  runId: string;
  projectId: string;
  proposalId: string;
};
const cookies = new Map<string, string>();

async function signIn(employeeId: string): Promise<string> {
  const cached = cookies.get(employeeId);
  if (cached) return cached;
  const res = await fetch(`${BASE}/api/auth/dev/sign-in`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE! },
    body: JSON.stringify({ employeeId }),
    redirect: "manual",
  });
  if (res.status !== 200) throw new Error(`dev sign-in failed (${res.status}); start the server with DEV_LOGIN=1 outside production`);
  const cookie = (res.headers.getSetCookie?.() ?? []).map((s) => s.split(";")[0]).join("; ");
  cookies.set(employeeId, cookie);
  return cookie;
}

async function status(path: string, employeeId?: string): Promise<number> {
  const headers: Record<string, string> = {};
  if (employeeId) headers.cookie = await signIn(employeeId);
  const res = await fetch(`${BASE}${path}`, { headers, redirect: "manual" });
  await res.arrayBuffer();
  return res.status;
}

/** A download URL validly signed for `employeeId` (as if minted for them), mirroring platform/storage. */
function signedFileUrl(fileId: string, employeeId: string): string {
  const key = createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "").update("kw-file-url-v1").digest();
  const exp = Math.floor(Date.now() / 1000) + 120;
  const sig = createHmac("sha256", key).update(`${fileId}|${employeeId}|${exp}|attachment`).digest("base64url");
  return `/api/files/${fileId}?exp=${exp}&d=attachment&sig=${sig}`;
}

describe.skipIf(!BASE)("HTTP status codes (403/404 decided before streaming)", () => {
  beforeAll(async () => {
    dbm = await import("@/platform/db/client");
    const { db } = dbm;
    const { employees } = await import("@/modules/org/schema");
    const { salarySlips, payrollRuns } = await import("@/modules/payroll/schema");
    const { proposals } = await import("@/modules/proposals/schema");
    const code = async (c: string) => {
      const [e] = await db.select({ id: employees.id }).from(employees).where(eq(employees.employeeCode, c));
      if (!e) throw new Error(`${c} is not seeded; run pnpm db:seed`);
      return e.id;
    };
    ids.employee = await code("EMP-007");
    ids.admin = await code("EMP-005");
    ids.manager = await code("EMP-003");
    ids.superAdmin = await code("EMP-002");
    const [slip] = await db
      .select({ employeeId: salarySlips.employeeId, fileId: salarySlips.pdfFileId })
      .from(salarySlips)
      .innerJoin(employees, eq(employees.id, salarySlips.employeeId))
      .where(and(isNotNull(salarySlips.pdfFileId), eq(employees.role, "employee"), ne(salarySlips.employeeId, ids.employee)))
      .orderBy(asc(employees.employeeCode));
    if (!slip?.fileId) throw new Error("expected a rendered slip for another employee in the seed");
    ids.slipOwner = slip.employeeId;
    ids.slipFile = slip.fileId;
    const [run] = await db.select({ id: payrollRuns.id }).from(payrollRuns).limit(1);
    ids.runId = run.id;
    const [proposal] = await db.select({ id: proposals.id, projectId: proposals.projectId }).from(proposals).limit(1);
    ids.proposalId = proposal.id;
    ids.projectId = proposal.projectId;
  }, 60_000);

  afterAll(async () => {
    await dbm?.closeDb?.();
  });

  it("signed-out page requests redirect to sign-in", async () => {
    expect(await status("/dashboard")).toBe(307);
  });

  it("unknown pages and unknown ids are 404", async () => {
    const unknown = randomUUID();
    expect(await status("/no/such/page", ids.employee)).toBe(404);
    expect(await status(`/projects/${unknown}`, ids.manager)).toBe(404);
    expect(await status(`/projects/${unknown}/specs`, ids.manager)).toBe(404);
    expect(await status("/projects/not-a-uuid", ids.manager)).toBe(404);
    expect(await status(`/projects/${ids.projectId}/proposals/${unknown}`, ids.manager)).toBe(404);
    expect(await status(`/tasks/${unknown}`, ids.employee)).toBe(404);
    expect(await status(`/leave/requests/${unknown}`, ids.employee)).toBe(404);
    expect(await status(`/eod/reports/${unknown}`, ids.employee)).toBe(404);
    expect(await status(`/clients/${unknown}`, ids.manager)).toBe(404);
    expect(await status(`/payroll/runs/${unknown}`, ids.superAdmin)).toBe(404);
  });

  it("the pricing page is 404 for non-holders of pricing.view and 200 for holders", async () => {
    const pricing = `/projects/${ids.projectId}/proposals/${ids.proposalId}/pricing`;
    expect(await status(`/projects/${ids.projectId}/proposals/${ids.proposalId}`, ids.admin)).toBe(200);
    expect(await status(pricing, ids.admin)).toBe(404);
    expect(await status(pricing, ids.employee)).toBe(404);
    expect(await status(pricing, ids.manager)).toBe(200);
  });

  it("other people's slips and payroll are refused; your own slip downloads", async () => {
    const theirs = await status(signedFileUrl(ids.slipFile, ids.employee), ids.employee);
    expect([403, 404]).toContain(theirs);
    // A link minted for the owner is useless to anyone else.
    expect(await status(signedFileUrl(ids.slipFile, ids.slipOwner), ids.employee)).toBe(403);
    expect(await status(signedFileUrl(ids.slipFile, ids.slipOwner), ids.slipOwner)).toBe(200);
    expect(await status(`/payroll/runs/${ids.runId}`, ids.employee)).toBe(403);
    expect(await status("/payroll", ids.employee)).toBe(403);
    expect(await status("/my/salary", ids.employee)).toBe(200);
  });

  it("permission-gated pages are 403 without the permission and 200 with it", async () => {
    expect(await status("/finance", ids.employee)).toBe(403);
    expect(await status("/finance/settings", ids.manager)).toBe(403);
    // FINX-01: finance and payroll are Super Admin only; a Manager is refused like everyone else.
    expect(await status("/finance", ids.manager)).toBe(403);
    expect(await status("/finance/expenses", ids.admin)).toBe(403);
    expect(await status("/payroll", ids.manager)).toBe(403);
    expect(await status("/my/salary", ids.manager)).toBe(200);
    for (const p of ["/finance", "/finance/transactions", "/finance/accounts", "/finance/invoices", "/finance/retainers", "/finance/bills", "/finance/reports", "/finance/expenses", "/finance/settings", "/payroll"]) {
      expect(await status(p, ids.superAdmin), p).toBe(200);
      expect(await status(p, ids.admin), p).toBe(403);
    }
    expect(await status("/eod/team", ids.employee)).toBe(403);
    expect(await status("/admin/audit", ids.employee)).toBe(403);
    expect(await status("/forbidden", ids.employee)).toBe(403);
    expect(await status("/dashboard", ids.employee)).toBe(200);
  });
});
