import { resolvePermissions, type PermissionOverride } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import type { Role } from "@/platform/authz/permissions";

/** Build an in-memory Actor for pure authz tests. */
export function fakeActor(role: Role, opts: { id?: string; team?: string[]; overrides?: PermissionOverride[]; readOnly?: boolean } = {}): Actor {
  const id = opts.id ?? `emp-${role}`;
  return {
    kind: "user",
    userId: `user-${id}`,
    sessionId: `sess-${id}`,
    employeeId: id,
    employeeCode: "EMP-999",
    name: `Test ${role}`,
    email: `${role}@example.com`,
    role,
    timezone: "Asia/Karachi",
    image: null,
    permissions: resolvePermissions(role, opts.overrides ?? []),
    teamIds: [],
    ledTeamIds: [],
    teamScopeEmployeeIds: new Set([id, ...(opts.team ?? [])]),
    readOnly: opts.readOnly ?? false,
    impersonator: null,
  };
}
