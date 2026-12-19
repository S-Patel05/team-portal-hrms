/**
 * Clash detection for the recorder, for imports and for the server (KEY-02). Three levels, in
 * plain English:
 * - block: cannot be used (browser or computer key, unsafe combination, built-in key, invalid);
 * - replaceable: another action already uses these keys. "Use it here instead" moves them;
 * - warn: allowed, with a heads-up (Ctrl+Shift switching keyboard language, single keys off).
 * Bindings follow the person between a Mac and a Windows laptop, so clashes are checked on both.
 * CLIENT-SAFE and pure.
 */
import { bindingKey, formatBinding, hasCommandModifier, isCharacterKeyBinding, NAVIGATION_KEYS, parseBinding, pressKey, type Binding, type Platform } from "./keys";
import { reservedAnywhere } from "./reserved";
import { BUILT_IN_KEYS, type ShortcutScope } from "./registry";

export type ProblemSeverity = "block" | "replaceable" | "warn";
export type ProblemKind = "reserved" | "unsafe" | "built-in" | "own-keys" | "same-keys" | "prefix" | "other-platform" | "single-key-off" | "language-switch";

export interface Problem {
  kind: ProblemKind;
  severity: ProblemSeverity;
  message: string;
  /** Actions that already use these keys (for "Use it here instead"). */
  actionIds?: string[];
}

export interface BindingCheck {
  problems: Problem[];
  /** No blocking problem. Replaceable clashes still need "Use it here instead". */
  allowed: boolean;
  /** Every action whose binding would have to be removed to save this one. */
  clashesWith: string[];
}

/** What the checker needs to know about the other actions the person can use. */
export interface CheckAction {
  id: string;
  label: string;
  scope: ShortcutScope;
  bindings: Binding[];
}

/** The action a binding is being recorded for. */
export interface CheckTarget {
  id: string;
  scope: ShortcutScope;
  /** Also works while typing in a field (the command bar). */
  allowInInputs?: boolean;
  /** Also works inside an open dialog. */
  allowInDialogs?: boolean;
  /** Which of the action's own bindings is being replaced; null or absent when adding one. */
  editIndex?: number | null;
}

const LIST_ONLY_KEYS = new Set(["Enter", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"]);
const PLATFORMS: Platform[] = ["mac", "other"];

const scopesOverlap = (a: ShortcutScope, b: ShortcutScope) => a === "global" || b === "global" || a === b;
const otherPlatformOf = (p: Platform): Platform => (p === "mac" ? "other" : "mac");
const platformName = (p: Platform) => (p === "mac" ? "a Mac" : "Windows");

function unsafeReason(b: Binding, scope: ShortcutScope, platform: Platform): string | null {
  for (const p of b) {
    const alt = p.mods.includes("Alt");
    const cmd = p.mods.includes("Mod") || p.mods.includes("Ctrl");
    if (alt && cmd) return "Ctrl and Alt together type special letters on many keyboards (AltGr), so this could fire while someone is typing.";
    if (alt && !cmd) return platform === "mac" ? "Option with a key types special characters on a Mac, so this could fire while typing." : "Alt with a key opens browser menus on Windows, so this could clash with the browser.";
    if (!hasCommandModifier(p) && NAVIGATION_KEYS.has(p.key)) {
      if (scope === "list" && LIST_ONLY_KEYS.has(p.key) && !p.mods.includes("Shift")) continue;
      const k = formatBinding([p], platform);
      return `${k} on its own already moves around the page or edits text. Hold ${platform === "mac" ? "⌘" : "Ctrl"} with it, or pick a letter.`;
    }
  }
  return null;
}

/**
 * Alt or AltGr chords, or Tab, Enter, Escape, arrows and the like on their own (outside a list).
 * The server refuses these too, whatever the client sends.
 */
export function isUnsafeBinding(b: Binding, scope: ShortcutScope): boolean {
  return unsafeReason(b, scope, "other") !== null;
}

/** Built-in Ctrl/⌘ keys (⌘Enter sends a form); plain built-in keys are covered by the unsafe rule. */
const BUILT_IN_CHORDS = BUILT_IN_KEYS.flatMap((g) => g.rows.flatMap((r) => r.bindings.map((s) => ({ binding: parseBinding(s)!, label: r.label })))).filter(
  (x) => x.binding && x.binding.length === 1 && hasCommandModifier(x.binding[0]!),
);

/** The built-in key this binding would collide with, if any (on either platform). */
export function builtInFor(b: Binding): { label: string } | null {
  if (b.length !== 1) return null;
  for (const p of PLATFORMS) {
    const k = bindingKey(b, p);
    const hit = BUILT_IN_CHORDS.find((x) => bindingKey(x.binding, p) === k);
    if (hit) return { label: hit.label };
  }
  return null;
}

type ClashKind = "same" | "prefix";

/** How two bindings clash on one platform (same keys, or one is the first key of the other). */
function clashOn(a: Binding, b: Binding, platform: Platform): ClashKind | null {
  if (!a[0] || !b[0]) return null;
  if (bindingKey(a, platform) === bindingKey(b, platform)) return "same";
  return a.length !== b.length && pressKey(a[0], platform) === pressKey(b[0], platform) ? "prefix" : null;
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * Check one candidate binding for an action against the reserved list, the safety rules, the
 * built-in keys, the action's own other bindings and every other action the person can use (in
 * overlapping scopes, on this platform and on the other one).
 */
export function checkBinding(candidate: Binding, target: CheckTarget, others: CheckAction[], opts: { platform: Platform; singleKeyEnabled: boolean }): BindingCheck {
  const { platform } = opts;
  const otherPlatform = otherPlatformOf(platform);
  const problems: Problem[] = [];
  const shown = formatBinding(candidate, platform);

  if (candidate.length < 1 || candidate.length > 2) {
    problems.push({ kind: "unsafe", severity: "block", message: "Use one key combination, or two keys pressed one after the other." });
  }

  for (const p of candidate) {
    const hit = reservedAnywhere(p, platform);
    if (!hit) continue;
    const keys = formatBinding([p], hit.platform);
    const owner = hit.combo.owner === "browser" ? "the browser" : "the computer";
    const subject = hit.platform === platform ? (hit.combo.owner === "browser" ? "Your browser" : "Your computer") : `On ${platformName(hit.platform)}, ${owner}`;
    problems.push({
      kind: "reserved",
      severity: "block",
      message:
        hit.combo.level === "hard"
          ? `${subject} uses ${keys} to ${hit.combo.does}, so the portal can’t use it.`
          : `${subject} uses ${keys} to ${hit.combo.does}. To keep that working, pick other keys.`,
    });
    break;
  }

  const unsafe = unsafeReason(candidate, target.scope, platform);
  if (unsafe) problems.push({ kind: "unsafe", severity: "block", message: unsafe });

  const builtIn = builtInFor(candidate);
  if (builtIn) {
    const what = lowerFirst(builtIn.label);
    problems.push(
      target.allowInInputs || target.allowInDialogs
        ? { kind: "built-in", severity: "block", message: `The portal already uses ${shown} to ${what}, so pressing it would do both. Pick other keys.` }
        : { kind: "built-in", severity: "warn", message: `The portal already uses ${shown} to ${what}. While you are writing in a form, that comes first.` },
    );
  }

  // The action's own other bindings: a sequence and its own first key can't both work.
  const own = others.find((o) => o.id === target.id);
  if (own) {
    const rest = own.bindings.filter((_, i) => i !== target.editIndex);
    for (const b of rest) {
      const kind = clashOn(candidate, b, platform) ?? clashOn(candidate, b, otherPlatform);
      if (kind !== "prefix") continue; // the same keys again are simply not added twice
      problems.push({
        kind: "own-keys",
        severity: "block",
        message: `This action already has ${formatBinding(b, platform)}, so ${shown} can’t work next to it. Remove that one first, or pick other keys.`,
      });
      break;
    }
  }

  // Same keys, and prefix clashes (G alone vs G then T), in overlapping scopes.
  const same = new Map<string, string>();
  const prefix = new Map<string, string>();
  const elsewhere = new Map<string, string>();
  for (const o of others) {
    if (o.id === target.id || !scopesOverlap(o.scope, target.scope)) continue;
    for (const b of o.bindings) {
      const here = clashOn(candidate, b, platform);
      if (here === "same") same.set(o.id, o.label);
      else if (here === "prefix") prefix.set(o.id, `${o.label} (${formatBinding(b, platform)})`);
      else if (clashOn(candidate, b, otherPlatform)) elsewhere.set(o.id, `${o.label} (${formatBinding(b, otherPlatform)})`);
    }
  }
  for (const id of [...same.keys(), ...prefix.keys()]) elsewhere.delete(id);
  if (same.size) {
    problems.push({ kind: "same-keys", severity: "replaceable", message: `${shown} is already used by ${[...same.values()].map((l) => `“${l}”`).join(" and ")}.`, actionIds: [...same.keys()] });
  }
  if (prefix.size) {
    const first = formatBinding([candidate[0]!], platform);
    const msg =
      candidate.length === 1
        ? `${first} is the first key of ${[...prefix.values()].map((l) => `“${l}”`).join(" and ")}, so both can’t work.`
        : `${first} on its own is already used by ${[...prefix.values()].map((l) => `“${l}”`).join(" and ")}, so both can’t work.`;
    problems.push({ kind: "prefix", severity: "replaceable", message: msg, actionIds: [...prefix.keys()] });
  }
  if (elsewhere.size) {
    problems.push({
      kind: "other-platform",
      severity: "replaceable",
      message: `On ${platformName(otherPlatform)} these keys (${formatBinding(candidate, otherPlatform)}) are the same as ${[...elsewhere.values()].map((l) => `“${l}”`).join(" and ")}, so both can’t work there.`,
      actionIds: [...elsewhere.keys()],
    });
  }

  if (candidate.some((p) => p.mods.includes("Shift") && (p.mods.includes("Mod") || p.mods.includes("Ctrl")))) {
    problems.push({ kind: "language-switch", severity: "warn", message: "On some Windows computers Ctrl+Shift switches the keyboard language. If that happens, pick other keys." });
  }
  if (!opts.singleKeyEnabled && isCharacterKeyBinding(candidate)) {
    problems.push({ kind: "single-key-off", severity: "warn", message: "Single-key shortcuts are turned off, so this will only work after you turn them on." });
  }

  const allowed = !problems.some((p) => p.severity === "block");
  const clashesWith = [...new Set(problems.filter((p) => p.severity === "replaceable").flatMap((p) => p.actionIds ?? []))];
  return { problems, allowed, clashesWith };
}

/** Do two bindings clash on this platform (same keys, or one is the first key of the other)? */
export function bindingsClash(a: Binding, b: Binding, platform: Platform): boolean {
  return clashOn(a, b, platform) !== null;
}

/** Do two bindings clash on a Mac or on Windows? (Saved bindings follow the person.) */
export function bindingsClashAnywhere(a: Binding, b: Binding): boolean {
  return PLATFORMS.some((p) => clashOn(a, b, p) !== null);
}

/** Pairs of actions whose effective bindings clash (used by the tests, import and the server). */
export function findClashes(actions: CheckAction[], platform: Platform): { a: string; b: string; keys: string }[] {
  const out: { a: string; b: string; keys: string }[] = [];
  for (let i = 0; i < actions.length; i++) {
    for (let j = i + 1; j < actions.length; j++) {
      const x = actions[i]!;
      const y = actions[j]!;
      if (!scopesOverlap(x.scope, y.scope)) continue;
      for (const bx of x.bindings) {
        for (const by of y.bindings) {
          if (bindingsClash(bx, by, platform)) out.push({ a: x.id, b: y.id, keys: `${bindingKey(bx, platform)} / ${bindingKey(by, platform)}` });
        }
      }
    }
  }
  return out;
}
