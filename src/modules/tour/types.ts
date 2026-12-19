/**
 * Guided tour contracts (launch). CLIENT-SAFE: no server imports.
 *
 * A tour is a short, ordered list of coach marks. Each step points at one element that carries a
 * `data-tour="<anchor>"` attribute (see `anchors.ts`), optionally after opening a page first. A
 * step whose element is not on screen (an empty list, a phone layout, a section the person cannot
 * see) is shown as a centred card with the same words, so a tour never gets stuck.
 */
import type { Permission, Role } from "@/platform/authz/permissions";

export type TourPlacement = "top" | "bottom" | "left" | "right" | "auto";

export interface TourStep {
  /** Stable within the tour (used for analytics-free resume and in tests). */
  id: string;
  /** `data-tour` value of the element to spotlight; null = a centred card. */
  anchor: string | null;
  /** Anchor to use below 1024px instead (the sidebar is a sheet on phones). null = centred. */
  phoneAnchor?: string | null;
  /** Open this page first (a real route, no dynamic segments). */
  path?: string;
  title: string;
  /** One or two plain sentences (DIRECTION-V3 §10: ≤ 20 words each where possible). */
  body: string;
  /** Words for phones when the layout differs (bottom bar and Menu instead of the sidebar). */
  phoneBody?: string;
  /** Shown only when the person holds ANY of these permissions. */
  needs?: Permission[];
  /** Hidden when the person holds ANY of these (a step that another step covers for them). */
  unless?: Permission[];
  /** Shown only for these roles. */
  roles?: Role[];
  placement?: TourPlacement;
  /** An optional link inside the card ("Open Payroll", "Add your first client"). */
  cta?: { label: string; href: string };
}

export type TourKind = "app" | "page";

export interface TourDef {
  id: string;
  kind: TourKind;
  title: string;
  /** One line for Help and the command bar. */
  summary: string;
  /** About how long it takes, in minutes. */
  minutes: number;
  /** The tour is offered to people holding ANY of these permissions (omit = everyone). */
  needs?: Permission[];
  roles?: Role[];
  /**
   * Page tours only: the route pattern where the tour is offered on the first visit, with `*` for
   * one dynamic segment (`/payroll/runs/*`). The tour never navigates away from it.
   */
  page?: string;
  steps: TourStep[];
}

/** Where a person is in one tour (`tour_progress` row). */
export type TourStatus = "active" | "paused" | "done" | "dismissed";

export interface TourProgressEntry {
  status: TourStatus;
  step: number;
  /** ISO time of the last change. */
  updatedAt: string;
}

export type TourProgressMap = Record<string, TourProgressEntry>;

/** Who is taking the tour (filters steps and tours). */
export interface TourAudience {
  role: Role;
  permissions: readonly string[];
}
