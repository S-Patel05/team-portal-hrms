import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { assertWritable } from "@/platform/authz/policy";
import { DomainError } from "@/platform/errors";
import { channels, publish } from "@/platform/realtime/publish";
import type { Actor } from "@/platform/authz/actor";
import { DEFAULT_PREFS, overrideClashes, sameAsDefault, sanitizeOverrides, type ShortcutOverrides, type ShortcutPrefs } from "@/platform/shortcuts/overrides";
import { actionAllowed, shortcutAction, SHORTCUT_ACTIONS } from "@/platform/shortcuts/registry";
import { shortcutOverrides, shortcutSettings } from "./schema";

/**
 * Keyboard shortcut preferences (KEY-02, KEY-03, KEY-05). Self only: every query is keyed on
 * the signed-in person's own employee id, no permission reads anyone else's rows, and admins
 * have no view of them (they see the default map instead). In a "view as" session the target's
 * private shortcuts are not loaded (defaults apply) and nothing can be saved.
 */

export const SHORTCUTS_CHANGED = "shortcuts.changed";

/** The person's switches and overrides (differences from the defaults only). */
export async function getMyShortcutPrefs(actor: Actor): Promise<ShortcutPrefs> {
  if (actor.impersonator) return DEFAULT_PREFS;
  const [settings, rows] = await Promise.all([
    db.select({ singleKey: shortcutSettings.singleKey, hints: shortcutSettings.hints }).from(shortcutSettings).where(eq(shortcutSettings.employeeId, actor.employeeId)).limit(1),
    db.select({ actionId: shortcutOverrides.actionId, bindings: shortcutOverrides.bindings }).from(shortcutOverrides).where(eq(shortcutOverrides.employeeId, actor.employeeId)),
  ]);
  const raw: Record<string, unknown> = {};
  for (const r of rows) raw[r.actionId] = r.bindings;
  return {
    overrides: sanitizeOverrides(raw),
    singleKey: settings[0]?.singleKey ?? DEFAULT_PREFS.singleKey,
    hints: settings[0]?.hints ?? DEFAULT_PREFS.hints,
  };
}

async function changed(actor: Actor) {
  // Ids only; the person's other tabs and devices refetch through the authorized action.
  await publish(db, channels.employee(actor.employeeId), { type: SHORTCUTS_CHANGED }).catch(() => undefined);
}

/** True when these bindings equal the action's defaults on both platforms (then no row is kept). */
function isDefault(actionId: string, bindings: string[]) {
  const a = shortcutAction(actionId)!;
  return sameAsDefault(a, bindings, "mac") && sameAsDefault(a, bindings, "other");
}

/** The actions this person can use (the same rule the browser and the command bar use). */
function usableActions(actor: Actor) {
  const perms = new Set<string>(actor.permissions.keys());
  return SHORTCUT_ACTIONS.filter((a) => actionAllowed(a, perms));
}

/**
 * Refuse a set of overrides that puts two of the person's actions on the same keys (or one on
 * the first key of another's sequence), on a Mac or on Windows. The browser checks first; this
 * catches a stale tab, a hand-made request or a client bug. `changed` limits the check to pairs
 * that involve those actions, so an old clash elsewhere never blocks an unrelated change.
 */
function assertNoClashes(actor: Actor, overrides: ShortcutOverrides, changed?: ReadonlySet<string>) {
  const clash = overrideClashes(overrides, usableActions(actor), changed)[0];
  if (!clash) return;
  const label = (id: string) => shortcutAction(id)?.label ?? id;
  throw new DomainError(`“${label(clash.a)}” and “${label(clash.b)}” would use the same keys, so only one could work. Change one of them, then try again.`);
}

/**
 * Save one action's bindings. `bindings: null` puts it back to the default. `others` carries
 * the new bindings of actions the keys were taken from ("Use it here instead"), saved in the
 * same transaction so the person never ends up with two actions on one key.
 */
export async function saveMyShortcut(actor: Actor, input: { actionId: string; bindings: string[] | null; others?: Record<string, string[]> }): Promise<ShortcutPrefs> {
  assertWritable(actor);
  if (!shortcutAction(input.actionId)) throw new DomainError("That shortcut doesn’t exist any more. Reload the page and try again.");
  const others = sanitizeOverrides(Object.fromEntries(Object.entries(input.others ?? {}).filter(([id]) => id !== input.actionId)));
  await db.transaction(async (tx) => {
    // The person's shortcuts after this change, checked for clashes before anything is written.
    const rows = await tx.select({ actionId: shortcutOverrides.actionId, bindings: shortcutOverrides.bindings }).from(shortcutOverrides).where(eq(shortcutOverrides.employeeId, actor.employeeId));
    const next: ShortcutOverrides = sanitizeOverrides(Object.fromEntries(rows.map((r) => [r.actionId, r.bindings])));
    if (input.bindings === null) delete next[input.actionId];
    else next[input.actionId] = sanitizeOverrides({ [input.actionId]: input.bindings })[input.actionId] ?? [];
    Object.assign(next, others);
    assertNoClashes(actor, next, new Set([input.actionId, ...Object.keys(others)]));

    const put = async (actionId: string, bindings: string[] | null) => {
      if (bindings === null || isDefault(actionId, bindings)) {
        await tx.delete(shortcutOverrides).where(and(eq(shortcutOverrides.employeeId, actor.employeeId), eq(shortcutOverrides.actionId, actionId)));
        return;
      }
      await tx
        .insert(shortcutOverrides)
        .values({ employeeId: actor.employeeId, actionId, bindings })
        .onConflictDoUpdate({ target: [shortcutOverrides.employeeId, shortcutOverrides.actionId], set: { bindings, updatedAt: new Date() } });
    };
    if (input.bindings === null) await put(input.actionId, null);
    else {
      const clean = sanitizeOverrides({ [input.actionId]: input.bindings })[input.actionId] ?? [];
      if (input.bindings.length > 0 && clean.length === 0) throw new DomainError("Those keys can’t be used. Pick other keys.");
      await put(input.actionId, clean);
    }
    for (const [id, bindings] of Object.entries(others)) await put(id, bindings);
  });
  await changed(actor);
  return getMyShortcutPrefs(actor);
}

/** Put every shortcut back to the default (or only `actionIds`). Switches are kept. */
export async function resetMyShortcuts(actor: Actor, actionIds?: string[]): Promise<ShortcutPrefs> {
  assertWritable(actor);
  const where = actionIds?.length
    ? and(eq(shortcutOverrides.employeeId, actor.employeeId), inArray(shortcutOverrides.actionId, actionIds))
    : eq(shortcutOverrides.employeeId, actor.employeeId);
  await db.delete(shortcutOverrides).where(where);
  await changed(actor);
  return getMyShortcutPrefs(actor);
}

/** The two switches: single-key shortcuts (WCAG 2.1.4) and keycap hints. */
export async function setMyShortcutSwitches(actor: Actor, patch: { singleKey?: boolean; hints?: boolean }): Promise<ShortcutPrefs> {
  assertWritable(actor);
  const current = await getMyShortcutPrefs(actor);
  const next = { singleKey: patch.singleKey ?? current.singleKey, hints: patch.hints ?? current.hints };
  await db
    .insert(shortcutSettings)
    .values({ employeeId: actor.employeeId, ...next })
    .onConflictDoUpdate({ target: shortcutSettings.employeeId, set: { ...next, updatedAt: new Date() } });
  await changed(actor);
  return getMyShortcutPrefs(actor);
}

/**
 * Replace all of the person's shortcuts with an imported set, validated again here: unusable
 * keys are dropped, and a set that would put two actions on one key is refused.
 */
export async function importMyShortcuts(actor: Actor, input: { overrides: ShortcutOverrides; singleKey?: boolean; hints?: boolean }): Promise<ShortcutPrefs> {
  assertWritable(actor);
  const clean = sanitizeOverrides(input.overrides);
  assertNoClashes(actor, clean);
  const rows = Object.entries(clean)
    .filter(([id, b]) => !isDefault(id, b))
    .map(([actionId, bindings]) => ({ employeeId: actor.employeeId, actionId, bindings }));
  await db.transaction(async (tx) => {
    await tx.delete(shortcutOverrides).where(eq(shortcutOverrides.employeeId, actor.employeeId));
    if (rows.length) await tx.insert(shortcutOverrides).values(rows);
    if (input.singleKey !== undefined || input.hints !== undefined) {
      const [cur] = await tx.select().from(shortcutSettings).where(eq(shortcutSettings.employeeId, actor.employeeId)).limit(1);
      const next = { singleKey: input.singleKey ?? cur?.singleKey ?? true, hints: input.hints ?? cur?.hints ?? true };
      await tx
        .insert(shortcutSettings)
        .values({ employeeId: actor.employeeId, ...next })
        .onConflictDoUpdate({ target: shortcutSettings.employeeId, set: { ...next, updatedAt: new Date() } });
    }
  });
  await changed(actor);
  return getMyShortcutPrefs(actor);
}
