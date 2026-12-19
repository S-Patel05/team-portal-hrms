/**
 * Command palette action contract (PLAT-05). CLIENT-SAFE: modules export
 * `paletteActions: PaletteAction[]` from `src/modules/<m>/palette.ts` and must not import
 * server-only code there (server actions from a "use server" file are fine).
 */
import type { LucideIcon } from "lucide-react";
import type { Permission } from "./authz/permissions";

export type ActionResultLike = { ok: boolean; error?: { message: string } } | void;

export interface PaletteAction {
  id: string;
  label: string;
  /** Group heading in the palette, e.g. "Attendance", "Actions". */
  group: string;
  icon?: LucideIcon;
  keywords?: string[];
  /** Only shown to actors holding this permission. */
  permission?: Permission;
  /**
   * Finer check than `permission` (an any-of list, or "has at least one step for this person"):
   * the action is shown only when this returns true for the actor's permissions.
   */
  visible?: (permissions: ReadonlySet<string>) => boolean;
  /** Rank above other matching actions (the one general entry in a family, e.g. "Take the tour"). */
  lead?: boolean;
  /** Navigate to a route. */
  href?: string;
  /** Run a server action (imported from a module's "use server" actions.ts). */
  run?: () => Promise<ActionResultLike>;
  /** Toast shown after a successful `run`. */
  successMessage?: string;
  /** Keyboard hint shown on the right, e.g. "G D". */
  shortcut?: string;
}
