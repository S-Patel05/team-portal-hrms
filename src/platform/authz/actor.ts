import type { Permission, Role, Scope } from "./permissions";

/**
 * The authenticated principal every service function takes first (Actor-first DAL).
 * Serialize with `toActorDTO` before passing to client components.
 */
export interface Actor {
  kind: "user" | "system";
  userId: string | null;
  sessionId: string | null;
  employeeId: string;
  employeeCode: string;
  name: string;
  email: string;
  role: Role;
  timezone: string;
  image: string | null;
  /** Effective permissions with their widest scope. */
  permissions: ReadonlyMap<Permission, Scope>;
  /** Teams the actor belongs to / leads. */
  teamIds: readonly string[];
  ledTeamIds: readonly string[];
  /** Employees within the actor's "team" scope (led-team members + reporting subtree + self). */
  teamScopeEmployeeIds: ReadonlySet<string>;
  /** True during "view as" (RBAC-06): every mutation is refused. */
  readOnly: boolean;
  /** During "view as": who is looking. `seesLegalNames` false hides the target's own legal name from them. */
  impersonator: { employeeId: string; name: string; seesLegalNames?: boolean } | null;
  /**
   * Set when the request came through a connected browser extension (EXT-01, /api/ext/v1):
   * `permissions` are already clamped to the connection's scopes, and legal names are never
   * visible (`canSeeLegalName`). Absent for portal sessions, jobs and scripts.
   */
  via?: { kind: "extension"; grantId: string; scopes: readonly string[] };
}

export interface ActorDTO {
  employeeId: string;
  employeeCode: string;
  name: string;
  email: string;
  role: Role;
  timezone: string;
  image: string | null;
  permissions: Permission[];
  readOnly: boolean;
  impersonator: { employeeId: string; name: string } | null;
}

export function toActorDTO(actor: Actor): ActorDTO {
  return {
    employeeId: actor.employeeId,
    employeeCode: actor.employeeCode,
    name: actor.name,
    email: actor.email,
    role: actor.role,
    timezone: actor.timezone,
    image: actor.image,
    permissions: [...actor.permissions.keys()],
    readOnly: actor.readOnly,
    impersonator: actor.impersonator ? { employeeId: actor.impersonator.employeeId, name: actor.impersonator.name } : null,
  };
}

export const SYSTEM_EMPLOYEE_ID = "00000000-0000-7000-8000-000000000000";
