import type { ReactNode } from "react";
import type { Permission, Role } from "./authz/permissions";
import type { Actor } from "./authz/actor";

/**
 * Dashboard widget contract (PLAT-08). Modules export `widgets: DashboardWidget[]` from
 * `src/modules/<m>/widgets.tsx`. `render` is an async server component function.
 */
export interface DashboardWidget {
  id: string;
  title: string;
  /** Lower renders first. Foundation slots: 0-99 reserved; modules use 100+. */
  order: number;
  /** Grid span: sm = 1/3, md = 1/2, lg = 2/3, full = whole row (on desktop). */
  size: "sm" | "md" | "lg" | "full";
  /** Shown only when the actor holds this permission. */
  permission?: Permission;
  /** Shown only for these roles (omit for all). */
  roles?: Role[];
  render: (props: { actor: Actor }) => Promise<ReactNode> | ReactNode;
}
