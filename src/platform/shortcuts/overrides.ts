/**
 * Per-person shortcut preferences (KEY-02, KEY-03): only the DIFFERENCES from the defaults are
 * stored, so people pick up improved defaults automatically. An override replaces all of an
 * action's bindings; an empty list means "no shortcut". CLIENT-SAFE and pure: the server uses
 * `sanitizeOverrides` before saving, the browser uses `effectiveBindings`.
 */
import { z } from "zod";
import { bindingsClashAnywhere, findClashes, isUnsafeBinding } from "./conflicts";
import { bindingToString, parseBinding, type Binding, type Platform } from "./keys";
import { reservedAnywhere } from "./reserved";
import { defaultBindings, shortcutAction, SHORTCUT_ACTION_IDS, SHORTCUT_ACTIONS, type ShortcutAction } from "./registry";

/** actionId → binding strings ([] = removed). */
export type ShortcutOverrides = Record<string, string[]>;

export interface ShortcutPrefs {
  overrides: ShortcutOverrides;
  /** WCAG 2.1.4 switch: letter, number and symbol shortcuts (incl. sequences like G then T). */
  singleKey: boolean;
  /** Show keycaps in the command bar, tooltips and menus. */
  hints: boolean;
}

export const DEFAULT_PREFS: ShortcutPrefs = { overrides: {}, singleKey: true, hints: true };

export const MAX_BINDINGS_PER_ACTION = 3;

/**
 * Keep only valid entries: known action ids, parseable bindings (at most two presses),
 * nothing a browser or the computer owns, nothing unsafe for the action's scope (Tab, Escape or
 * arrows on their own, Alt or AltGr chords), no binding that clashes with another of the same
 * action (G next to G then D), at most three bindings per action, no duplicates.
 * Returns canonical binding strings.
 */
export function sanitizeOverrides(raw: unknown): ShortcutOverrides {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: ShortcutOverrides = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!SHORTCUT_ACTION_IDS.has(id) || !Array.isArray(value)) continue;
    const scope = shortcutAction(id)!.scope;
    const kept: Binding[] = [];
    const list: string[] = [];
    for (const v of value) {
      if (typeof v !== "string") continue;
      const b = parseBinding(v);
      if (!b || isReservedBinding(b) || isUnsafeBinding(b, scope)) continue;
      if (kept.some((k) => bindingsClashAnywhere(k, b))) continue; // a repeat, or G next to G then D
      kept.push(b);
      list.push(bindingToString(b));
      if (list.length >= MAX_BINDINGS_PER_ACTION) break;
    }
    // Keys were given but none can be used: keep the defaults rather than silently unbinding.
    if (value.length > 0 && list.length === 0) continue;
    out[id] = list;
  }
  return out;
}

/** A browser or computer key on either platform: never saved, whatever the client sends. */
export function isReservedBinding(b: Binding): boolean {
  return b.some((p) => reservedAnywhere(p, "mac") || reservedAnywhere(p, "other"));
}

/** Same bindings as the defaults? (Then the override is dropped rather than stored.) */
export function sameAsDefault(a: ShortcutAction, bindings: string[], platform: Platform): boolean {
  const d = defaultBindings(a, platform).map((s) => bindingToString(parseBinding(s)!));
  return d.length === bindings.length && d.every((s, i) => s === bindings[i]);
}

/** Effective bindings per action: the person's override when there is one, else the defaults. */
export function effectiveBindings(overrides: ShortcutOverrides, platform: Platform, actions: ShortcutAction[] = SHORTCUT_ACTIONS): Map<string, Binding[]> {
  const map = new Map<string, Binding[]>();
  for (const a of actions) {
    const src = Object.prototype.hasOwnProperty.call(overrides, a.id) ? overrides[a.id]! : defaultBindings(a, platform);
    map.set(
      a.id,
      src.map(parseBinding).filter((b): b is Binding => b !== null),
    );
  }
  return map;
}

/**
 * Pairs of actions that would share keys with these overrides, on a Mac or on Windows (saved
 * bindings follow the person). `actions` should be the ones the person can use. With `only`,
 * just the pairs that involve one of those actions (so an old clash elsewhere does not block
 * an unrelated change).
 */
export function overrideClashes(overrides: ShortcutOverrides, actions: ShortcutAction[], only?: ReadonlySet<string>): { a: string; b: string; keys: string }[] {
  const seen = new Set<string>();
  const out: { a: string; b: string; keys: string }[] = [];
  for (const platform of ["mac", "other"] as const) {
    const eff = effectiveBindings(overrides, platform, actions);
    const list = actions.map((a) => ({ id: a.id, label: a.label, scope: a.scope, bindings: eff.get(a.id) ?? [] }));
    for (const c of findClashes(list, platform)) {
      if (only && !only.has(c.a) && !only.has(c.b)) continue;
      const k = `${c.a}|${c.b}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(c);
    }
  }
  return out;
}

// ------------------------------------------------------------------ export / import file

export const SHORTCUTS_FILE_KIND = "portal-keyboard-shortcuts";

export const shortcutsFileSchema = z.object({
  kind: z.literal(SHORTCUTS_FILE_KIND),
  version: z.literal(1),
  singleKey: z.boolean().optional(),
  hints: z.boolean().optional(),
  overrides: z.record(z.string().max(80), z.array(z.string().max(60)).max(MAX_BINDINGS_PER_ACTION)),
});
export type ShortcutsFile = z.infer<typeof shortcutsFileSchema>;

export function toShortcutsFile(prefs: ShortcutPrefs): ShortcutsFile {
  return { kind: SHORTCUTS_FILE_KIND, version: 1, singleKey: prefs.singleKey, hints: prefs.hints, overrides: prefs.overrides };
}

/** Parse an uploaded file. Unknown actions and invalid keys are dropped and counted. */
export function parseShortcutsFile(text: string): { ok: true; file: ShortcutsFile; skipped: number } | { ok: false; error: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "This file isn’t a shortcuts file (it isn’t valid JSON)." };
  }
  const parsed = shortcutsFileSchema.safeParse(json);
  if (!parsed.success) return { ok: false, error: "This file isn’t a shortcuts file. Export one from this page and try again." };
  const clean = sanitizeOverrides(parsed.data.overrides);
  // Each dropped key counts once; an unknown action with no keys still counts as one skipped entry.
  let skipped = 0;
  for (const [id, list] of Object.entries(parsed.data.overrides)) {
    const kept = Object.prototype.hasOwnProperty.call(clean, id) ? clean[id]!.length : -1;
    skipped += kept < 0 ? Math.max(1, list.length) : list.length - kept;
  }
  return { ok: true, file: { ...parsed.data, overrides: clean }, skipped };
}
