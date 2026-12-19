/**
 * Key bindings: the portable text form, parsing, matching and display (KEY-02, KEY-04).
 * CLIENT-SAFE and pure (no DOM globals at import time) so the server can validate saved
 * bindings with the same rules the browser uses.
 *
 * Text form ("binding string"):
 *   binding = press | press " " press          (a chord, or two presses one after the other)
 *   press   = [mod "+"]* key
 *   mod     = "Mod" | "Ctrl" | "Alt" | "Shift" (Mod = ⌘ on a Mac, Ctrl on Windows and Linux)
 *   key     = "A".."Z" | "0".."9" | a punctuation character | a named key (Enter, Escape, ArrowUp…)
 * e.g. "Mod+K", "G T", "?", "Shift+D". Stored with "Mod" so one saved binding works on a Mac
 * and on a Windows laptop.
 *
 * Matching uses tinykeys (`parseKeybinding` + `matchKeybindingPress`) for each press. Letters and
 * punctuation match the CHARACTER the key types, so on AZERTY, QWERTZ or Dvorak the key labelled
 * A runs the "A" shortcut. Only when the key types no Latin character (an Urdu, Arabic or
 * Cyrillic layout, a dead key, Option on a Mac) do they fall back to the physical key (`KeyG`,
 * the US position of "/"), so "G then L" still works with the layout set to Urdu. Digits always
 * match the number row by position (AZERTY types "&" there without Shift).
 */
import { matchKeybindingPress, parseKeybinding, type KeybindingPress } from "tinykeys";

export type Platform = "mac" | "other";
export type Modifier = "Mod" | "Ctrl" | "Alt" | "Shift";

export interface Press {
  mods: Modifier[];
  key: string;
}
/** One or two presses. */
export type Binding = Press[];

const MOD_ORDER: Modifier[] = ["Mod", "Ctrl", "Alt", "Shift"];

export const NAMED_KEYS = [
  "Enter",
  "Escape",
  "Tab",
  "Backspace",
  "Delete",
  "Space",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Insert",
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
] as const;
const NAMED = new Set<string>(NAMED_KEYS);

/** Keys that move focus, scroll or edit on their own; never character keys. */
export const NAVIGATION_KEYS = new Set(["Enter", "Escape", "Tab", "Backspace", "Delete", "Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Insert"]);

/** US physical position of each punctuation character (fallback for other layouts). */
const PUNCT_CODE: Record<string, { code: string; shift: boolean }> = {
  "/": { code: "Slash", shift: false },
  "?": { code: "Slash", shift: true },
  ",": { code: "Comma", shift: false },
  "<": { code: "Comma", shift: true },
  ".": { code: "Period", shift: false },
  ">": { code: "Period", shift: true },
  ";": { code: "Semicolon", shift: false },
  ":": { code: "Semicolon", shift: true },
  "'": { code: "Quote", shift: false },
  '"': { code: "Quote", shift: true },
  "[": { code: "BracketLeft", shift: false },
  "{": { code: "BracketLeft", shift: true },
  "]": { code: "BracketRight", shift: false },
  "}": { code: "BracketRight", shift: true },
  "\\": { code: "Backslash", shift: false },
  "|": { code: "Backslash", shift: true },
  "`": { code: "Backquote", shift: false },
  "~": { code: "Backquote", shift: true },
  "-": { code: "Minus", shift: false },
  _: { code: "Minus", shift: true },
  "=": { code: "Equal", shift: false },
  Plus: { code: "Equal", shift: true },
};
const CODE_PUNCT: Record<string, string> = Object.fromEntries(Object.entries(PUNCT_CODE).filter(([, v]) => !v.shift).map(([k, v]) => [v.code, k]));
const CODE_PUNCT_SHIFT: Record<string, string> = Object.fromEntries(Object.entries(PUNCT_CODE).filter(([, v]) => v.shift).map(([k, v]) => [v.code, k]));

export const isLetter = (key: string) => /^[A-Z]$/.test(key);
export const isDigit = (key: string) => /^[0-9]$/.test(key);
/** A printable symbol (not a letter or digit): "/", "?", ",", "Plus"… */
export const isSymbol = (key: string) => key === "Plus" || (key.length === 1 && !isLetter(key) && !isDigit(key) && key !== " ");
export const isPrintable = (key: string) => isLetter(key) || isDigit(key) || isSymbol(key);

// ------------------------------------------------------------------ parse / serialize

function normMod(raw: string): Modifier | null {
  switch (raw.toLowerCase()) {
    case "mod":
    case "$mod":
    case "cmd":
    case "command":
    case "meta":
      return "Mod";
    case "ctrl":
    case "control":
      return "Ctrl";
    case "alt":
    case "option":
    case "opt":
      return "Alt";
    case "shift":
      return "Shift";
    default:
      return null;
  }
}

function normKey(raw: string): string | null {
  if (!raw) return null;
  if (raw === "+") return "Plus";
  if (raw.length === 1) {
    if (/[a-z]/i.test(raw)) return raw.toUpperCase();
    if (raw === " ") return "Space";
    return raw;
  }
  const lower = raw.toLowerCase();
  if (lower === "esc") return "Escape";
  if (lower === "return") return "Enter";
  if (lower === "plus") return "Plus";
  if (lower === "up") return "ArrowUp";
  if (lower === "down") return "ArrowDown";
  if (lower === "left") return "ArrowLeft";
  if (lower === "right") return "ArrowRight";
  if (lower === "del") return "Delete";
  const named = NAMED_KEYS.find((k) => k.toLowerCase() === lower);
  return named ?? null;
}

/** Canonical press: modifiers in a fixed order, no duplicates, no Shift on symbols ("?" not "Shift+/"). */
export function normalizePress(p: Press): Press {
  const set = new Set(p.mods);
  if (isSymbol(p.key)) set.delete("Shift");
  return { mods: MOD_ORDER.filter((m) => set.has(m)), key: p.key };
}

export function parsePress(text: string): Press | null {
  const t = text.trim();
  if (!t) return null;
  if (t === "+") return { mods: [], key: "Plus" };
  // Split on "+" but keep a trailing "+" as the key ("Mod++").
  const parts = t.endsWith("++") ? [...t.slice(0, -2).split("+"), "+"] : t.split("+");
  const keyRaw = parts.pop()!;
  const key = normKey(keyRaw);
  if (!key) return null;
  const mods: Modifier[] = [];
  for (const m of parts) {
    const n = normMod(m);
    if (!n) return null;
    mods.push(n);
  }
  return normalizePress({ mods, key });
}

/** Parse a binding string; null when it is not valid (more than two presses, unknown key…). */
export function parseBinding(text: string): Binding | null {
  if (typeof text !== "string" || text.length > 60) return null;
  const presses = text.trim().split(/\s+/).filter(Boolean);
  if (presses.length < 1 || presses.length > 2) return null;
  const out: Binding = [];
  for (const p of presses) {
    const press = parsePress(p);
    if (!press) return null;
    out.push(press);
  }
  return out;
}

export function pressToString(p: Press): string {
  const n = normalizePress(p);
  return [...n.mods, n.key].join("+");
}

export function bindingToString(b: Binding): string {
  return b.map(pressToString).join(" ");
}

/** Canonical form of a binding string (or null if invalid). */
export function normalizeBindingString(text: string): string | null {
  const b = parseBinding(text);
  return b ? bindingToString(b) : null;
}

/**
 * Comparison key for conflicts. "Ctrl" and "Mod" are the same physical key on Windows and
 * Linux, so they compare equal there.
 */
export function pressKey(p: Press, platform: Platform): string {
  const mods = new Set(p.mods);
  if (platform === "other" && mods.has("Ctrl")) {
    mods.delete("Ctrl");
    mods.add("Mod");
  }
  return pressToString({ mods: [...mods], key: p.key });
}
export function bindingKey(b: Binding, platform: Platform): string {
  return b.map((p) => pressKey(p, platform)).join(" ");
}

export const samePress = (a: Press, b: Press, platform: Platform) => pressKey(a, platform) === pressKey(b, platform);

export const hasCommandModifier = (p: Press) => p.mods.includes("Mod") || p.mods.includes("Ctrl") || p.mods.includes("Alt");

/**
 * WCAG 2.2 SC 2.1.4 "character key shortcut": the first press uses only a letter, number,
 * punctuation or symbol (Shift allowed, since Shift+D still types "D"). Sequences like G then T
 * count too. These are the shortcuts the "Single-key shortcuts" switch turns off.
 */
export function isCharacterKeyBinding(b: Binding): boolean {
  const first = b[0];
  return Boolean(first) && !hasCommandModifier(first!) && isPrintable(first!.key);
}

// ------------------------------------------------------------------ platform

/** Best-effort platform from a navigator-like object (userAgentData first, then platform/userAgent). */
export function detectPlatform(nav?: { platform?: string; userAgent?: string; userAgentData?: { platform?: string } } | null): Platform {
  if (!nav) return "other";
  const p = nav.userAgentData?.platform || nav.platform || nav.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(p) ? "mac" : "other";
}

// ------------------------------------------------------------------ events → presses

const PURE_MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "Fn", "FnLock", "Hyper", "Super", "OS", "NumLock", "ScrollLock"]);

export interface KeyEventLike {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  getModifierState?: (key: string) => boolean;
}

export const isModifierOnly = (e: Pick<KeyEventLike, "key">) => PURE_MODIFIERS.has(e.key);

/** IME composition (Urdu, Chinese…) or the 229 "process key": never a shortcut. */
export const isComposing = (e: Pick<KeyEventLike, "isComposing" | "keyCode">) => Boolean(e.isComposing) || e.keyCode === 229;

/**
 * The press a key event represents, for the recorder and "search by keys". Same rule as
 * matching: the Latin letter or symbol the key types (AZERTY records the "A" it shows), the
 * physical key only when it types something else (a non-Latin layout still records "G"), and
 * the number row by position. Returns null for a lone modifier, IME composition, or the Windows
 * key (owned by the operating system).
 */
export function eventToPress(e: KeyEventLike, platform: Platform): Press | null {
  if (isModifierOnly(e) || isComposing(e)) return null;
  if (platform === "other" && e.metaKey) return null;
  let key: string | null = null;
  const letter = /^Key([A-Z])$/.exec(e.code ?? "");
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code ?? "");
  const ascii = isPrintableAsciiKey(e.key);
  if (ascii && /^[a-z]$/i.test(e.key)) key = e.key.toUpperCase();
  else if (digit) key = digit[1]!;
  else if (ascii) key = e.key === "+" ? "Plus" : e.key;
  else if (e.code === "Space" || e.key === " ") key = "Space";
  else if (NAMED.has(e.key)) key = e.key;
  else if (e.key === "Esc") key = "Escape";
  else if (letter) key = letter[1]!;
  // A non-Latin character or a dead key on a punctuation key (e.g. "؟" on an Urdu layout): use the US position.
  else key = (e.shiftKey ? CODE_PUNCT_SHIFT[e.code] : CODE_PUNCT[e.code]) ?? null;
  if (!key) return null;
  const mods: Modifier[] = [];
  if (platform === "mac") {
    if (e.metaKey) mods.push("Mod");
    if (e.ctrlKey) mods.push("Ctrl");
  } else if (e.ctrlKey) mods.push("Mod");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  return normalizePress({ mods, key });
}

/** One printable ASCII character (a Latin letter, digit or symbol; not Space). */
export const isPrintableAsciiKey = (c: string | undefined): c is string => typeof c === "string" && c.length === 1 && c.charCodeAt(0) >= 0x21 && c.charCodeAt(0) <= 0x7e;

// ------------------------------------------------------------------ matching (tinykeys)

function tinyMods(p: Press, platform: Platform): string[] {
  return p.mods
    .filter((m) => m !== "Shift")
    .map((m) => (m === "Mod" ? (platform === "mac" ? "Meta" : "Control") : m === "Ctrl" ? "Control" : "Alt"));
}

/**
 * One way a key event can satisfy a press. `physical` alternatives match the key's position
 * and only apply when the key types no Latin character (see `usesPhysicalKey`).
 */
export interface TinykeysAlternative {
  keys: string;
  physical: boolean;
}

/** The tinykeys press strings that satisfy one of our presses (alternatives). */
export function pressToTinykeys(p: Press, platform: Platform): TinykeysAlternative[] {
  const mods = tinyMods(p, platform);
  const shift = p.mods.includes("Shift") ? ["Shift"] : [];
  const join = (parts: string[]) => parts.join("+");
  if (isLetter(p.key)) {
    return [
      { keys: join([...mods, ...shift, p.key]), physical: false },
      { keys: join([...mods, ...shift, `Key${p.key}`]), physical: true },
    ];
  }
  if (isDigit(p.key)) {
    return [
      { keys: join([...mods, ...shift, `Digit${p.key}`]), physical: false },
      { keys: join([...mods, ...shift, `Numpad${p.key}`]), physical: false },
    ];
  }
  if (isSymbol(p.key)) {
    const ch = p.key === "Plus" ? "+" : p.key;
    const alts: TinykeysAlternative[] = [{ keys: join([...mods, "[Shift]", ch]), physical: false }];
    const phys = PUNCT_CODE[p.key];
    if (phys) alts.push({ keys: join([...mods, ...(phys.shift ? ["Shift"] : []), phys.code]), physical: true });
    return alts;
  }
  return [{ keys: join([...mods, ...shift, p.key]), physical: false }];
}

const parseCache = new Map<string, { press: KeybindingPress; physical: boolean }[]>();
function compiled(p: Press, platform: Platform) {
  const id = `${platform}|${pressToString(p)}`;
  let hit = parseCache.get(id);
  if (!hit) {
    hit = pressToTinykeys(p, platform).map((a) => ({ press: parseKeybinding(a.keys)[0]!, physical: a.physical }));
    parseCache.set(id, hit);
  }
  return hit;
}

/**
 * Match by physical position only when the key does not type a Latin letter or symbol: a
 * non-Latin layout (Urdu, Arabic, Cyrillic), a dead key, Option on a Mac, or no `key` at all.
 */
export const usesPhysicalKey = (e: Pick<KeyEventLike, "key">) => !isPrintableAsciiKey(e.key);

/**
 * Some keyboards (on-screen and remote-desktop keyboards, automation) send no physical `code`.
 * Then a Latin letter or digit stands in for its key, so "G then T" still works.
 */
function physicalCodeFallback(e: KeyEventLike): string | null {
  if (e.code && e.code !== "Unidentified") return null;
  if (/^[a-z]$/i.test(e.key)) return `Key${e.key.toUpperCase()}`;
  if (/^[0-9]$/.test(e.key)) return `Digit${e.key}`;
  return null;
}

function withModifierState(e: KeyEventLike): KeyboardEvent {
  const code = physicalCodeFallback(e);
  if (typeof e.getModifierState === "function" && !code) return e as unknown as KeyboardEvent;
  const state: Record<string, boolean> = { Shift: e.shiftKey, Control: e.ctrlKey, Alt: e.altKey, Meta: e.metaKey };
  const getModifierState = typeof e.getModifierState === "function" ? e.getModifierState.bind(e) : (k: string) => Boolean(state[k]);
  return { key: e.key, code: code ?? e.code, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, getModifierState } as unknown as KeyboardEvent;
}

/** Does this key event match this press on this platform? */
export function matchPress(e: KeyEventLike, p: Press, platform: Platform): boolean {
  const ev = withModifierState(e);
  const physical = usesPhysicalKey(e);
  return compiled(p, platform).some((alt) => (physical || !alt.physical) && matchKeybindingPress(ev, alt.press));
}

// ------------------------------------------------------------------ display

const MAC_MOD: Record<Modifier, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Mod: "⌘" };
const PC_MOD: Record<Modifier, string> = { Ctrl: "Ctrl", Alt: "Alt", Shift: "Shift", Mod: "Ctrl" };
const MAC_ORDER: Modifier[] = ["Ctrl", "Alt", "Shift", "Mod"];
const PC_ORDER: Modifier[] = ["Mod", "Ctrl", "Alt", "Shift"];

const KEY_LABEL: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Escape: "Esc",
  Plus: "+",
  PageUp: "Page Up",
  PageDown: "Page Down",
  Delete: "Delete",
};
const SPOKEN_KEY: Record<string, string> = {
  ArrowUp: "Up arrow",
  ArrowDown: "Down arrow",
  ArrowLeft: "Left arrow",
  ArrowRight: "Right arrow",
  Escape: "Escape",
  Plus: "Plus",
  "?": "Question mark",
  "/": "Slash",
  ".": "Period",
  ",": "Comma",
};

export const keyLabel = (key: string) => KEY_LABEL[key] ?? key;

/**
 * The keycaps for one press, in the platform's order: Mac symbols ⌃ ⌥ ⇧ ⌘ then the key
 * (["⌘", "K"]), Windows and Linux words (["Ctrl", "Shift", "K"]). One string per keycap.
 */
export function pressCaps(p: Press, platform: Platform): string[] {
  const order = platform === "mac" ? MAC_ORDER : PC_ORDER;
  const labels = platform === "mac" ? MAC_MOD : PC_MOD;
  const mods = new Set(p.mods);
  if (platform === "other" && mods.has("Ctrl")) {
    mods.delete("Ctrl");
    mods.add("Mod");
  }
  return [...order.filter((m) => mods.has(m)).map((m) => labels[m]), keyLabel(p.key)];
}

/** Plain text for one binding: "⌘K", "Ctrl+Shift+K", "G then T". */
export function formatBinding(b: Binding, platform: Platform): string {
  return b.map((p) => pressCaps(p, platform).join(platform === "mac" ? "" : "+")).join(" then ");
}

/** Words for screen readers and tooltips: "Command K", "Control Shift K", "G then T". */
export function spokenBinding(b: Binding, platform: Platform): string {
  const name: Record<Modifier, string> = platform === "mac" ? { Mod: "Command", Ctrl: "Control", Alt: "Option", Shift: "Shift" } : { Mod: "Control", Ctrl: "Control", Alt: "Alt", Shift: "Shift" };
  return b
    .map((p) => {
      const order = platform === "mac" ? MAC_ORDER : PC_ORDER;
      const mods = [...new Set(order.filter((m) => p.mods.includes(m)).map((m) => name[m]))];
      return [...mods, SPOKEN_KEY[p.key] ?? p.key].join(" ");
    })
    .join(" then ");
}

/**
 * `aria-keyshortcuts` value: chord alternatives only (never sequences, never character keys),
 * using the ARIA modifier names. Returns undefined when nothing qualifies.
 */
export function ariaKeyShortcuts(bindings: Binding[], platform: Platform): string | undefined {
  const out = bindings
    .filter((b) => b.length === 1 && hasCommandModifier(b[0]!))
    .map((b) => {
      const p = b[0]!;
      const mods = p.mods.map((m) => (m === "Mod" ? (platform === "mac" ? "Meta" : "Control") : m === "Ctrl" ? "Control" : m));
      const key = p.key === "Plus" ? "+" : p.key === "Space" ? "Space" : p.key;
      return [...new Set(mods), key].join("+");
    });
  return out.length ? out.join(" ") : undefined;
}
