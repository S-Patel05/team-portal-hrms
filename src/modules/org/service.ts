import "server-only";

/**
 * Module "org" service (Actor-first DAL, owner: PEOPLE). Every exported function takes
 * `actor: Actor` first and authorizes with `authorize()/can()` from `@/platform/authz`.
 *
 *  people      ORG-01 records, lifecycle, ORG-06 self-service profile + change requests
 *  teams       ORG-02/03 team types, teams, memberships, leads, primary team
 *  directory   ORG-04 directory (+ presence slot) and ORG-05 org chart
 *  documents   ORG-07 employee documents (signed URLs) and issued assets
 *  checklists  ORG-08 onboarding / offboarding
 *  payout      ORG-09 encrypted payout details, masked summary, worker-sealed reveal
 *  access      RBAC-02/03/06 roles, grants, allowlist, view-as, sign-in attempts
 */
export * from "./services/people";
export * from "./services/teams";
export * from "./services/directory";
export * from "./services/documents";
export * from "./services/checklists";
export * from "./services/payout";
export * from "./services/access";
export type { PresenceView, PresenceTone } from "./presence-adapter";
