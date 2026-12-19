import { eq } from "drizzle-orm";
import type { Role } from "@/platform/authz/permissions";

let counter = 0;

/** Insert an active employee with a provisioned Better Auth user. Import lazily (after createTestDb). */
export async function makeEmployee(
  opts: { role?: Role; name?: string; timezone?: string; managerId?: string; status?: "active" | "inactive"; emailDomain?: string } = {},
) {
  const { db } = await import("@/platform/db/client");
  const { employees } = await import("@/modules/org/schema");
  const { provisionUserForEmployee } = await import("@/modules/identity/service");
  counter += 1;
  const n = `${Date.now().toString(36)}${counter}`;
  const name = opts.name ?? `Person ${n}`;
  const [row] = await db
    .insert(employees)
    .values({
      employeeCode: `T-${n}`,
      firstName: name.split(" ")[0],
      lastName: name.split(" ").slice(1).join(" ") || "Test",
      displayName: name,
      workEmail: `p${n}@${opts.emailDomain ?? "example.com"}`,
      designation: "Engineer",
      department: "Technical Delivery",
      dateOfJoining: "2026-01-01",
      timezone: opts.timezone ?? "Asia/Karachi",
      role: opts.role ?? "employee",
      status: opts.status ?? "active",
      reportingManagerId: opts.managerId ?? null,
    })
    .returning();
  const userId = await provisionUserForEmployee(db, row);
  const [fresh] = await db.select().from(employees).where(eq(employees.id, row.id));
  return { ...fresh, userId };
}

export async function actorFor(employeeId: string, sessionId: string | null = null) {
  const { loadActorForEmployee } = await import("@/platform/authz/load-actor");
  const a = await loadActorForEmployee(employeeId, { userId: null, sessionId });
  if (!a) throw new Error("no actor");
  return a;
}

export async function makeTeam(name: string, members: { employeeId: string; lead?: boolean; primary?: boolean }[]) {
  const { db } = await import("@/platform/db/client");
  const { teamTypes, teams, teamMemberships } = await import("@/modules/org/schema");
  const slug = `${name.toLowerCase().replace(/\W+/g, "-")}-${Date.now().toString(36)}${++counter}`;
  const [type] = await db.insert(teamTypes).values({ name: `Type ${slug}`, slug: `type-${slug}` }).returning();
  const [team] = await db.insert(teams).values({ name: `${name} ${slug}`, slug, teamTypeId: type.id }).returning();
  for (const m of members) {
    await db.insert(teamMemberships).values({ teamId: team.id, employeeId: m.employeeId, isLead: m.lead ?? false, isPrimary: m.primary ?? true });
  }
  return team;
}
