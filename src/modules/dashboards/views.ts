/**
 * Role dashboards (PLAT-08): which views exist, who may open them, where each role lands,
 * and how the module widgets are composed into a view. CLIENT-SAFE and pure, so the
 * placement rules are unit-tested without a database. Owner: DASHBOARDS.
 *
 * A view is two stacked columns (main 2/3, side 1/3 on desktop) instead of one masonry
 * grid: widgets of different heights never leave holes, and the order on a phone is the
 * order written here (main first, then side).
 */
import type { Permission, Role } from "@/platform/authz/permissions";

export const DASHBOARD_VIEWS = ["day", "team", "finance", "pipeline", "company"] as const;
export type DashboardViewId = (typeof DASHBOARD_VIEWS)[number];

export interface DashboardViewDef {
  id: DashboardViewId;
  label: string;
  /** One line under the tabs: what this view is for. */
  purpose: string;
  /** The actor needs at least one of these to open the view. */
  anyOf: Permission[];
}

export const VIEW_DEFS: Record<DashboardViewId, DashboardViewDef> = {
  day: { id: "day", label: "My day", purpose: "Your day, your work, your end-of-day report and what is coming up.", anyOf: ["attendance.self", "tasks.self", "leave.self", "salary.self"] },
  team: { id: "team", label: "Team", purpose: "Who is working across your offices, what is stuck, and what needs your decision.", anyOf: ["attendance.team.read", "eod.team.read", "leave.approve"] },
  finance: { id: "finance", label: "Finance", purpose: "Payroll status, remittance and reconciliation, and where the money went.", anyOf: ["finance.view"] },
  pipeline: { id: "pipeline", label: "Pipeline", purpose: "Client projects by stage, specifications waiting for review or agreement, open questions and AI spend.", anyOf: ["projects.manage"] },
  company: { id: "company", label: "Company", purpose: "People and access, AI budget, and what the audit log has seen this week.", anyOf: ["audit.read"] },
};

/**
 * Where each role lands when it opens the portal (role-first landing). Company statistics (people,
 * audit, AI) are a tab, never the landing view (DIRECTION-V3 ban A20): admins land on their team,
 * owners on the money that waits for them.
 */
export const ROLE_HOME: Record<Role, DashboardViewId> = {
  employee: "day",
  team_lead: "team",
  manager: "team",
  admin: "team",
  super_admin: "finance",
};

export interface ActorLike {
  role: Role;
  permissions: { has(p: Permission): boolean };
}

export function canOpenView(actor: ActorLike, view: DashboardViewId): boolean {
  return VIEW_DEFS[view].anyOf.some((p) => actor.permissions.has(p));
}

export function availableViews(actor: ActorLike): DashboardViewDef[] {
  return DASHBOARD_VIEWS.filter((v) => canOpenView(actor, v)).map((v) => VIEW_DEFS[v]);
}

/** The view to render: the requested one when the actor may open it, else the role's home, else the first available. */
export function resolveView(actor: ActorLike, requested?: string | null): DashboardViewId | null {
  const views = availableViews(actor).map((v) => v.id);
  if (views.length === 0) return null;
  if (requested && (views as string[]).includes(requested)) return requested as DashboardViewId;
  const home = ROLE_HOME[actor.role];
  return views.includes(home) ? home : views[0];
}

export type Column = "main" | "side";
export interface Placement {
  view: DashboardViewId;
  column: Column;
  /** Lower renders first within the column. */
  rank: number;
}

/**
 * Explicit placements. A widget may appear in more than one view. Widgets not listed here
 * (new modules, wave-2 widgets) are placed by `fallbackPlacement`.
 */
export const PLACEMENTS: Record<string, Placement[]> = {
  // My day
  // DIRECTION.md §11.3: live slab · today's work · on the floor now | end of day · leave · payslip sheet · the rest.
  "attendance.today": [{ view: "day", column: "main", rank: 10 }],
  "dashboards.my-requests": [{ view: "day", column: "main", rank: 15 }],
  "tasks.mine": [{ view: "day", column: "main", rank: 20 }],
  "foundation.teams": [{ view: "day", column: "main", rank: 30 }],
  // Updates live in the Inbox; on Home they repeated "Your requests" and the hero (R2 "say it once").
  "foundation.notifications": [],
  "eod.today": [{ view: "day", column: "side", rank: 10 }],
  "leave.balance": [{ view: "day", column: "side", rank: 20 }],
  "payroll.my-latest-slip": [{ view: "day", column: "side", rank: 30 }],
  "holidays.upcoming": [{ view: "day", column: "side", rank: 40 }],
  "specs.reviews": [
    { view: "day", column: "side", rank: 50 },
    { view: "pipeline", column: "side", rank: 20 },
  ],
  "org.my-checklist-tasks": [{ view: "day", column: "side", rank: 60 }],
  // Private: renders only for the person themselves (never under "view as").
  "myspace.glance": [{ view: "day", column: "side", rank: 5 }],

  // Team
  "attendance.working-now": [{ view: "team", column: "main", rank: 10 }],
  "eod.team": [{ view: "team", column: "main", rank: 20 }],
  "tasks.team": [{ view: "team", column: "side", rank: 30 }],
  "dashboards.approvals": [{ view: "team", column: "side", rank: 10 }],
  "eod.blockers": [{ view: "team", column: "side", rank: 20 }],
  "dashboards.team-week": [{ view: "team", column: "main", rank: 40 }],
  // In Team the week strip (dashboards.team-week) shows the same leave as a calendar glance.
  "leave.out": [{ view: "day", column: "side", rank: 45 }],

  // Finance
  "dashboards.finance-trend": [{ view: "finance", column: "main", rank: 10 }],
  "dashboards.remittance": [{ view: "finance", column: "main", rank: 20 }],
  "payroll.current-run": [{ view: "finance", column: "side", rank: 10 }],
  // Its figures are folded into the cost trend's header in this view.
  "finance.month": [],
  "dashboards.expense-mix": [{ view: "finance", column: "side", rank: 30 }],

  // Pipeline
  "engine.pipeline": [{ view: "pipeline", column: "main", rank: 10 }],
  "dashboards.spec-pipeline": [{ view: "pipeline", column: "main", rank: 20 }],
  "dashboards.ai-spend": [
    { view: "pipeline", column: "side", rank: 10 },
    { view: "company", column: "side", rank: 20 },
  ],
  "specs.recent": [{ view: "pipeline", column: "side", rank: 30 }],

  // Company
  "dashboards.people-access": [{ view: "company", column: "main", rank: 10 }],
  "dashboards.audit-highlights": [{ view: "company", column: "main", rank: 20 }],
  "org.people-moves": [{ view: "company", column: "side", rank: 10 }],

  // Replaced by the "Needs attention" ledger at the top of every view.
  "foundation.attention": [],
};

const FALLBACK_BY_PREFIX: [prefix: string, view: DashboardViewId][] = [
  ["finance.", "finance"],
  ["payroll.", "finance"],
  ["expenses.", "finance"],
  ["compensation.", "finance"],
  ["projects.", "pipeline"],
  ["specs.", "pipeline"],
  ["engine.", "pipeline"],
  ["proposals.", "pipeline"],
  ["pricing.", "pipeline"],
  ["exports.", "pipeline"],
  ["changes.", "pipeline"],
  ["clients.", "pipeline"],
  ["ai.", "pipeline"],
  ["audit.", "company"],
  ["people.manage", "company"],
  ["roles.", "company"],
  ["settings.", "company"],
  ["brandkit.", "company"],
  ["attendance.team.", "team"],
  ["eod.team.", "team"],
  ["leave.approve", "team"],
  ["tasks.assign", "team"],
];

export interface PlaceableWidget {
  id: string;
  order: number;
  size: "sm" | "md" | "lg" | "full";
  permission?: Permission;
}

/** Unlisted widgets: view from the permission they need, column from their size. */
export function fallbackPlacement(w: PlaceableWidget): Placement {
  const view = (w.permission && FALLBACK_BY_PREFIX.find(([p]) => w.permission!.startsWith(p))?.[1]) || "day";
  return { view, column: w.size === "lg" || w.size === "full" ? "main" : "side", rank: 1000 + w.order };
}

export function placementsFor(w: PlaceableWidget): Placement[] {
  return PLACEMENTS[w.id] ?? [fallbackPlacement(w)];
}

/**
 * Compose one view from the widgets the actor may already see. If a view would show no
 * side column (or no main column), the lone column spans the page.
 */
export function composeView<W extends PlaceableWidget>(view: DashboardViewId, widgets: readonly W[]): { main: W[]; side: W[] } {
  const main: { w: W; rank: number }[] = [];
  const side: { w: W; rank: number }[] = [];
  for (const w of widgets) {
    for (const p of placementsFor(w)) {
      if (p.view !== view) continue;
      (p.column === "main" ? main : side).push({ w, rank: p.rank });
    }
  }
  const sort = (xs: { w: W; rank: number }[]) => xs.sort((a, b) => a.rank - b.rank || a.w.id.localeCompare(b.w.id)).map((x) => x.w);
  return { main: sort(main), side: sort(side) };
}
