/**
 * KEY-01/KEY-04: the shortcut registry and the binding grammar. The defaults must be valid,
 * clash-free on a Mac and on Windows, never use a browser or computer key, never use Alt on its
 * own or Ctrl+Alt, and point at things that exist (command bar actions and pages).
 */
import { describe, expect, it } from "vitest";
import { NAV_ITEMS } from "@/config/nav";
import { modulePaletteActions } from "@/modules/palette-registry";
import { findClashes, type CheckAction } from "@/platform/shortcuts/conflicts";
import {
  ariaKeyShortcuts,
  bindingToString,
  detectPlatform,
  eventToPress,
  formatBinding,
  isCharacterKeyBinding,
  matchPress,
  normalizeBindingString,
  parseBinding,
  spokenBinding,
  type KeyEventLike,
  type Platform,
} from "@/platform/shortcuts/keys";
import { reservedAnywhere } from "@/platform/shortcuts/reserved";
import { actionAllowed, BUILT_IN_KEYS, defaultBindings, LEADER_TITLES, SHORTCUT_ACTIONS, SHORTCUT_GROUPS } from "@/platform/shortcuts/registry";

const PLATFORMS: Platform[] = ["mac", "other"];

function key(partial: Partial<KeyEventLike> & { key: string; code: string }): KeyEventLike {
  return { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...partial };
}

describe("registry", () => {
  it("has unique, stable-looking ids and known groups", () => {
    const ids = SHORTCUT_ACTIONS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const a of SHORTCUT_ACTIONS) {
      expect(a.id).toMatch(/^[a-z]+\.[a-z0-9-]+$/);
      expect(SHORTCUT_GROUPS).toContain(a.group);
      expect(a.label.length).toBeGreaterThan(3);
    }
  });

  it("covers every common action named in KEY-01", () => {
    const ids = new Set(SHORTCUT_ACTIONS.filter((a) => a.defaults.length > 0).map((a) => a.id));
    for (const id of [
      "general.palette", // search / command bar
      "general.search",
      "general.theme",
      "general.shortcuts",
      "nav.dashboard",
      "nav.tasks",
      "nav.chat",
      "time.clock-in",
      "time.clock-out",
      "status.available",
      "create.task",
      "list.toggle-done", // complete task
      "create.leave",
      "approvals.approve",
      "approvals.reject",
      "create.eod",
    ]) {
      expect(ids, id).toContain(id);
    }
  });

  it("every default binding parses and is already in canonical form", () => {
    for (const a of SHORTCUT_ACTIONS) {
      for (const p of PLATFORMS) {
        for (const s of defaultBindings(a, p)) {
          expect(parseBinding(s), `${a.id} ${s}`).not.toBeNull();
          expect(normalizeBindingString(s), `${a.id} ${s}`).toBe(s);
        }
      }
    }
  });

  it("no default uses a browser or computer key on either platform", () => {
    for (const a of SHORTCUT_ACTIONS) {
      for (const p of PLATFORMS) {
        for (const s of defaultBindings(a, p)) {
          for (const press of parseBinding(s)!) expect(reservedAnywhere(press, p), `${a.id} ${s} on ${p}`).toBeNull();
        }
      }
    }
  });

  it("no default uses Alt on its own or Ctrl+Alt (special characters, AltGr)", () => {
    for (const a of SHORTCUT_ACTIONS) {
      for (const s of a.defaults) for (const p of parseBinding(s)!) expect(p.mods, `${a.id} ${s}`).not.toContain("Alt");
    }
  });

  it("the defaults never clash with each other (same keys or G vs G then T) on a Mac or on Windows", () => {
    for (const p of PLATFORMS) {
      const actions: CheckAction[] = SHORTCUT_ACTIONS.map((a) => ({ id: a.id, label: a.label, scope: a.scope, bindings: defaultBindings(a, p).map((s) => parseBinding(s)!) }));
      expect(findClashes(actions, p)).toEqual([]);
    }
  });

  it("command bar handlers point at real command bar actions; page handlers at real pages", () => {
    const paletteIds = new Set(modulePaletteActions.map((a) => a.id));
    const hrefs = new Set(NAV_ITEMS.map((n) => n.href));
    for (const a of SHORTCUT_ACTIONS) {
      if (a.handler.kind === "palette") expect(paletteIds, a.id).toContain(a.handler.paletteId);
      if (a.handler.kind === "href") expect(hrefs, a.id).toContain(a.handler.href);
      if (a.handler.kind === "scoped") expect(a.scope).toBe("list");
    }
  });

  it("the built-in (fixed) keys listed in the sheet parse too", () => {
    for (const g of BUILT_IN_KEYS) for (const r of g.rows) for (const k of r.bindings) expect(parseBinding(k), `${g.area}: ${k}`).not.toBeNull();
  });

  it("only modifier shortcuts may work while typing", () => {
    for (const a of SHORTCUT_ACTIONS.filter((x) => x.allowInInputs)) {
      for (const s of a.defaults) expect(isCharacterKeyBinding(parseBinding(s)!), `${a.id} ${s}`).toBe(false);
    }
  });

  it("every two-key default starts with a leader the hint can name (G, C or S)", () => {
    for (const a of SHORTCUT_ACTIONS) {
      for (const s of a.defaults) {
        const b = parseBinding(s)!;
        if (b.length === 2) expect(Object.keys(LEADER_TITLES), `${a.id} ${s}`).toContain(b[0]!.key);
      }
    }
  });

  it("filters by permission like the sidebar, and hides data-changing actions in view-as", () => {
    const clockIn = SHORTCUT_ACTIONS.find((a) => a.id === "time.clock-in")!;
    const dash = SHORTCUT_ACTIONS.find((a) => a.id === "nav.dashboard")!;
    const payroll = SHORTCUT_ACTIONS.find((a) => a.id === "nav.payroll")!;
    expect(actionAllowed(dash, new Set())).toBe(true);
    expect(actionAllowed(clockIn, new Set())).toBe(false);
    expect(actionAllowed(clockIn, new Set(["attendance.self"]))).toBe(true);
    expect(actionAllowed(clockIn, new Set(["attendance.self"]), true)).toBe(false);
    expect(actionAllowed(payroll, new Set(["payroll.approve"]))).toBe(true);
  });
});

describe("binding grammar and display (KEY-04)", () => {
  it("parses chords, sequences and aliases into one canonical form", () => {
    expect(normalizeBindingString("cmd+k")).toBe("Mod+K");
    expect(normalizeBindingString("ctrl+shift+l")).toBe("Ctrl+Shift+L");
    expect(normalizeBindingString("shift+mod+l")).toBe("Mod+Shift+L");
    expect(normalizeBindingString("g  t")).toBe("G T");
    expect(normalizeBindingString("Shift+/")).toBe("/");
    expect(normalizeBindingString("?")).toBe("?");
    expect(normalizeBindingString("Mod++")).toBe("Mod+Plus");
    expect(normalizeBindingString("esc")).toBe("Escape");
    expect(normalizeBindingString("G T X")).toBeNull();
    expect(normalizeBindingString("Hyper+K")).toBeNull();
    expect(normalizeBindingString("")).toBeNull();
  });

  it("shows Mac symbols in HIG order and Windows words, and sequences with 'then'", () => {
    expect(formatBinding(parseBinding("Mod+K")!, "mac")).toBe("⌘K");
    expect(formatBinding(parseBinding("Mod+K")!, "other")).toBe("Ctrl+K");
    expect(formatBinding(parseBinding("Mod+Shift+L")!, "mac")).toBe("⇧⌘L");
    expect(formatBinding(parseBinding("Ctrl+Alt+Shift+Mod+L")!, "mac")).toBe("⌃⌥⇧⌘L");
    expect(formatBinding(parseBinding("Mod+Shift+L")!, "other")).toBe("Ctrl+Shift+L");
    expect(formatBinding(parseBinding("G T")!, "mac")).toBe("G then T");
    expect(spokenBinding(parseBinding("Mod+K")!, "mac")).toBe("Command K");
    expect(spokenBinding(parseBinding("Mod+K")!, "other")).toBe("Control K");
    expect(spokenBinding(parseBinding("?")!, "other")).toBe("Question mark");
  });

  it("aria-keyshortcuts lists chords only (never sequences or single keys)", () => {
    expect(ariaKeyShortcuts([parseBinding("Mod+K")!], "mac")).toBe("Meta+K");
    expect(ariaKeyShortcuts([parseBinding("Mod+K")!], "other")).toBe("Control+K");
    expect(ariaKeyShortcuts([parseBinding("G T")!, parseBinding("?")!], "mac")).toBeUndefined();
  });

  it("knows a character-key shortcut (WCAG 2.1.4) from a modifier shortcut", () => {
    expect(isCharacterKeyBinding(parseBinding("G T")!)).toBe(true);
    expect(isCharacterKeyBinding(parseBinding("?")!)).toBe(true);
    expect(isCharacterKeyBinding(parseBinding("Shift+D")!)).toBe(true);
    expect(isCharacterKeyBinding(parseBinding("Mod+K")!)).toBe(false);
    expect(isCharacterKeyBinding(parseBinding("Enter")!)).toBe(false);
  });

  it("detects the platform from the browser", () => {
    expect(detectPlatform({ platform: "MacIntel" })).toBe("mac");
    expect(detectPlatform({ userAgentData: { platform: "macOS" } })).toBe("mac");
    expect(detectPlatform({ platform: "Win32" })).toBe("other");
    expect(detectPlatform(null)).toBe("other");
  });
});

describe("matching key presses (layouts, platforms)", () => {
  it("matches letters by the letter typed, and by the physical key only on a non-Latin layout (Urdu still triggers G)", () => {
    const g = parseBinding("G")![0]!;
    expect(matchPress(key({ key: "g", code: "KeyG" }), g, "other")).toBe(true);
    expect(matchPress(key({ key: "گ", code: "KeyG" }), g, "other")).toBe(true);
    // AZERTY, QWERTZ, Dvorak: the key labelled G runs G wherever it sits; the US G position does not.
    expect(matchPress(key({ key: "g", code: "KeyH" }), g, "other")).toBe(true);
    expect(matchPress(key({ key: "i", code: "KeyG" }), g, "other")).toBe(false);
    expect(matchPress(key({ key: "g", code: "KeyG", ctrlKey: true }), g, "other")).toBe(false);
    const a = parseBinding("A")![0]!;
    expect(matchPress(key({ key: "a", code: "KeyQ" }), a, "other")).toBe(true); // AZERTY A
    expect(matchPress(key({ key: "q", code: "KeyA" }), a, "other")).toBe(false); // AZERTY Q
    expect(bindingToString([eventToPress(key({ key: "a", code: "KeyQ" }), "other")!])).toBe("A");
    expect(bindingToString([eventToPress(key({ key: "å", code: "KeyA", altKey: true }), "mac")!])).toBe("Alt+A"); // Option types å
    // On-screen / remote keyboards that send no physical code: the letter stands in.
    expect(matchPress(key({ key: "g", code: "" }), g, "other")).toBe(true);
    expect(matchPress(key({ key: "h", code: "" }), g, "other")).toBe(false);
    expect(bindingToString([eventToPress(key({ key: "g", code: "" }), "other")!])).toBe("G");
  });

  it("Mod is ⌘ on a Mac and Ctrl elsewhere", () => {
    const k = parseBinding("Mod+K")![0]!;
    expect(matchPress(key({ key: "k", code: "KeyK", metaKey: true }), k, "mac")).toBe(true);
    expect(matchPress(key({ key: "k", code: "KeyK", ctrlKey: true }), k, "mac")).toBe(false);
    expect(matchPress(key({ key: "k", code: "KeyK", ctrlKey: true }), k, "other")).toBe(true);
    expect(matchPress(key({ key: "k", code: "KeyK", metaKey: true }), k, "other")).toBe(false);
  });

  it("matches ? by character (any layout) and by the US key position", () => {
    const q = parseBinding("?")![0]!;
    expect(matchPress(key({ key: "?", code: "Slash", shiftKey: true }), q, "mac")).toBe(true);
    expect(matchPress(key({ key: "?", code: "Minus", shiftKey: true }), q, "other")).toBe(true); // a layout with ? elsewhere
    expect(matchPress(key({ key: "؟", code: "Slash", shiftKey: true }), q, "other")).toBe(true); // Urdu question mark
    expect(matchPress(key({ key: "/", code: "Slash" }), q, "other")).toBe(false);
    // A German keyboard's "-" and "_" sit where US "/" is: they type themselves, not / or ?.
    const slash = parseBinding("/")![0]!;
    expect(matchPress(key({ key: "-", code: "Slash" }), slash, "other")).toBe(false);
    expect(matchPress(key({ key: "_", code: "Slash", shiftKey: true }), q, "other")).toBe(false);
    expect(matchPress(key({ key: "Dead", code: "Slash" }), slash, "other")).toBe(true); // a dead key falls back to the position
  });

  it("records presses from events, ignoring lone modifiers and IME composition", () => {
    expect(bindingToString([eventToPress(key({ key: "k", code: "KeyK", metaKey: true }), "mac")!])).toBe("Mod+K");
    expect(bindingToString([eventToPress(key({ key: "k", code: "KeyK", ctrlKey: true }), "other")!])).toBe("Mod+K");
    expect(bindingToString([eventToPress(key({ key: "ل", code: "KeyL" }), "other")!])).toBe("L");
    expect(bindingToString([eventToPress(key({ key: "?", code: "Slash", shiftKey: true }), "other")!])).toBe("?");
    expect(eventToPress(key({ key: "Shift", code: "ShiftLeft", shiftKey: true }), "other")).toBeNull();
    expect(eventToPress(key({ key: "Process", code: "KeyG", isComposing: true }), "other")).toBeNull();
    expect(eventToPress(key({ key: "g", code: "KeyG", keyCode: 229 }), "other")).toBeNull();
    expect(eventToPress(key({ key: "g", code: "KeyG", metaKey: true }), "other")).toBeNull(); // the Windows key
  });
});
