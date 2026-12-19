import { SYSTEM_EMPLOYEE_ID, type Actor } from "./actor";
import { PERMISSIONS, type Permission, type Scope } from "./permissions";

/**
 * The system actor for background jobs and seeds. Holds every permission at org scope;
 * use only inside the worker / scripts, never for request handling.
 */
export function systemActor(): Actor {
  const all = new Map<Permission, Scope>(PERMISSIONS.map((p) => [p, "org"]));
  return {
    kind: "system",
    userId: null,
    sessionId: null,
    employeeId: SYSTEM_EMPLOYEE_ID,
    employeeCode: "SYSTEM",
    name: "System",
    email: "system@localhost.invalid",
    role: "super_admin",
    timezone: "UTC",
    image: null,
    permissions: all,
    teamIds: [],
    ledTeamIds: [],
    teamScopeEmployeeIds: new Set(),
    readOnly: false,
    impersonator: null,
  };
}
