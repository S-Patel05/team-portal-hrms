// @vitest-environment jsdom
/**
 * KEY-01/KEY-03: the key engine. Shortcuts never fire while typing (inputs, textareas, selects,
 * rich-text editors, comboboxes) except ⌘K-style modifier shortcuts marked for it; IME
 * composition and auto-repeat are ignored; the single-key switch (WCAG 2.2 SC 2.1.4) turns off
 * every letter/number/symbol shortcut including sequences while Ctrl/⌘ shortcuts keep working;
 * sequences wait 1.5 s and show the "then press" hint after 400 ms; list actions only fire
 * inside a list; recording pauses everything.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isTypingTarget, ShortcutEngine, type EngineEntry, type PendingSequence } from "@/platform/shortcuts/engine";
import { parseBinding } from "@/platform/shortcuts/keys";

const entry = (id: string, keys: string[], extra: Partial<EngineEntry> = {}): EngineEntry => ({ id, scope: "global", bindings: keys.map((k) => parseBinding(k)!), ...extra });

function press(target: Element, init: KeyboardEventInit & { key: string; code: string }) {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
}

let fired: string[];
let pending: PendingSequence | null;
let engine: ShortcutEngine;
let onKey: (e: KeyboardEvent) => void;

function setup(entries: EngineEntry[], platform: "mac" | "other" = "other") {
  engine = new ShortcutEngine({
    platform,
    onTrigger: (id) => {
      fired.push(id);
    },
    onPendingChange: (p) => (pending = p),
  });
  engine.setEntries(entries);
  onKey = (e) => void engine.handleKeyDown(e);
  window.addEventListener("keydown", onKey);
}

const ENTRIES = [
  entry("general.palette", ["Mod+K"], { allowInInputs: true, allowInDialogs: true }),
  entry("general.shortcuts", ["?", "Mod+/"]),
  entry("general.theme", ["Shift+D"]),
  entry("nav.tasks", ["G T"]),
  entry("nav.leave", ["G L"]),
  entry("list.next", ["J", "ArrowDown"], { scope: "list", allowRepeat: true }),
  entry("tasks.quick-add", ["N"]),
];

beforeEach(() => {
  vi.useFakeTimers();
  fired = [];
  pending = null;
  document.body.innerHTML = `
    <main id="page">
      <button id="btn">A button</button>
      <input id="text" type="text" />
      <input id="check" type="checkbox" />
      <textarea id="area"></textarea>
      <select id="sel"><option>1</option></select>
      <div id="editor" contenteditable="true"><p id="para">Spec</p></div>
      <div id="combo" role="combobox" tabindex="0"></div>
      <div role="menu"><div id="menuitem" role="menuitem" tabindex="-1">Item</div></div>
      <div data-shortcut-scope="list"><div id="row" tabindex="0">Row</div></div>
      <div role="dialog" aria-modal="true"><button id="in-dialog">Inside</button></div>
    </main>`;
});
afterEach(() => {
  if (onKey) window.removeEventListener("keydown", onKey);
  engine?.dispose();
  vi.useRealTimers();
});

const $ = (id: string) => document.getElementById(id)!;

describe("typing guard (KEY-03)", () => {
  it("recognises every place people type", () => {
    for (const id of ["text", "area", "sel", "editor", "para", "combo", "menuitem"]) expect(isTypingTarget($(id)), id).toBe(true);
    for (const id of ["btn", "check", "row", "page"]) expect(isTypingTarget($(id)), id).toBe(false);
  });

  it("never fires single keys, sequences or Shift shortcuts in inputs, textareas, selects or editors", () => {
    setup(ENTRIES);
    for (const id of ["text", "area", "sel", "editor", "para", "combo"]) {
      const n = press($(id), { key: "n", code: "KeyN" });
      press($(id), { key: "?", code: "Slash", shiftKey: true });
      press($(id), { key: "D", code: "KeyD", shiftKey: true });
      press($(id), { key: "g", code: "KeyG" });
      press($(id), { key: "t", code: "KeyT" });
      expect(n.defaultPrevented, id).toBe(false);
    }
    expect(fired).toEqual([]);
    expect(pending).toBeNull();
  });

  it("still lets the command bar open from a text field (⌘K / Ctrl+K)", () => {
    setup(ENTRIES);
    press($("text"), { key: "k", code: "KeyK", ctrlKey: true });
    // Ctrl+/ is not marked for inputs, so it does nothing while typing.
    press($("text"), { key: "/", code: "Slash", ctrlKey: true });
    expect(fired).toEqual(["general.palette"]);
  });

  it("ignores IME composition (Urdu input) and the 229 process key", () => {
    setup(ENTRIES);
    press($("btn"), { key: "n", code: "KeyN", isComposing: true });
    press($("btn"), { key: "Process", code: "KeyN", keyCode: 229 } as KeyboardEventInit & { key: string; code: string });
    expect(fired).toEqual([]);
  });

  it("only modifier shortcuts marked for it work inside a dialog", () => {
    setup(ENTRIES);
    press($("in-dialog"), { key: "n", code: "KeyN" });
    press($("in-dialog"), { key: "k", code: "KeyK", ctrlKey: true });
    expect(fired).toEqual(["general.palette"]);
  });
});

describe("firing", () => {
  it("fires from anywhere outside a text field, with Mod per platform", () => {
    setup(ENTRIES, "mac");
    press($("btn"), { key: "n", code: "KeyN" });
    press(document.body, { key: "?", code: "Slash", shiftKey: true });
    press($("btn"), { key: "D", code: "KeyD", shiftKey: true });
    press($("btn"), { key: "k", code: "KeyK", metaKey: true });
    press($("btn"), { key: "k", code: "KeyK", ctrlKey: true }); // Ctrl+K is not ⌘K on a Mac
    expect(fired).toEqual(["tasks.quick-add", "general.shortcuts", "general.theme", "general.palette"]);
  });

  it("a plain letter does not fire a Shift shortcut, and auto-repeat is ignored", () => {
    setup(ENTRIES);
    press($("btn"), { key: "d", code: "KeyD" });
    press($("btn"), { key: "n", code: "KeyN", repeat: true });
    expect(fired).toEqual([]);
  });

  it("runs a sequence (G then T), with the hint after 400 ms that then stays", () => {
    setup(ENTRIES);
    const g = press($("btn"), { key: "g", code: "KeyG" });
    expect(g.defaultPrevented).toBe(true);
    expect(pending?.showHint).toBe(false);
    expect(pending?.options.map((o) => o.id)).toEqual(["nav.tasks", "nav.leave"]);
    vi.advanceTimersByTime(450);
    expect(pending?.showHint).toBe(true);
    vi.advanceTimersByTime(5000); // the hint does not race the clock
    expect(pending).not.toBeNull();
    press($("btn"), { key: "l", code: "KeyL" });
    expect(fired).toEqual(["nav.leave"]);
    expect(pending).toBeNull();
  });

  it("drops a sequence after 1.5 s without a hint pause, on Esc, or on a wrong key (which does nothing else)", () => {
    setup(ENTRIES);
    engine.setOptions({ hintDelayMs: 10_000 });
    press($("btn"), { key: "g", code: "KeyG" });
    vi.advanceTimersByTime(1600);
    press($("btn"), { key: "t", code: "KeyT" });
    expect(fired).toEqual([]);

    engine.setOptions({ hintDelayMs: 400 });
    press($("btn"), { key: "g", code: "KeyG" });
    press($("btn"), { key: "Escape", code: "Escape" });
    press($("btn"), { key: "t", code: "KeyT" });
    expect(fired).toEqual([]);

    press($("btn"), { key: "g", code: "KeyG" });
    const n = press($("btn"), { key: "n", code: "KeyN" }); // not "G then N", and not N either
    expect(n.defaultPrevented).toBe(true);
    expect(fired).toEqual([]);
  });

  it("Tab, arrows and other navigation keys end a sequence but keep their usual job", () => {
    setup(ENTRIES);
    press($("btn"), { key: "g", code: "KeyG" });
    const tab = press($("btn"), { key: "Tab", code: "Tab" });
    expect(tab.defaultPrevented).toBe(false);
    expect(engine.pendingSequence).toBeNull();
    press($("btn"), { key: "g", code: "KeyG" });
    expect(press($("btn"), { key: "Tab", code: "Tab", shiftKey: true }).defaultPrevented).toBe(false);
    press($("btn"), { key: "g", code: "KeyG" });
    expect(press($("btn"), { key: " ", code: "Space" }).defaultPrevented).toBe(false);
    // Inside a list the arrow still moves to the next row.
    press($("row"), { key: "g", code: "KeyG" });
    press($("row"), { key: "ArrowDown", code: "ArrowDown" });
    expect(fired).toEqual(["list.next"]);
  });

  it("matches the letter typed, or the physical key on an Urdu layout, so G then L still runs", () => {
    setup(ENTRIES);
    press($("btn"), { key: "گ", code: "KeyG" });
    press($("btn"), { key: "ل", code: "KeyL" });
    expect(fired).toEqual(["nav.leave"]);
  });

  it("list actions only fire while focus is inside a list, and may repeat there", () => {
    setup(ENTRIES);
    press($("btn"), { key: "j", code: "KeyJ" });
    press($("btn"), { key: "ArrowDown", code: "ArrowDown" });
    expect(fired).toEqual([]);
    press($("row"), { key: "j", code: "KeyJ" });
    press($("row"), { key: "ArrowDown", code: "ArrowDown", repeat: true });
    expect(fired).toEqual(["list.next", "list.next"]);
  });

  it("lets a handler decline, so the key keeps its normal job", () => {
    engine = new ShortcutEngine({ platform: "other", onTrigger: () => false });
    engine.setEntries(ENTRIES);
    const e = new KeyboardEvent("keydown", { key: "n", code: "KeyN", cancelable: true });
    Object.defineProperty(e, "target", { value: $("btn") });
    expect(engine.handleKeyDown(e)).toBe(false);
    expect(e.defaultPrevented).toBe(false);
  });

  it("pauses everything while recording a new shortcut", () => {
    setup(ENTRIES);
    const resume = engine.pause();
    press($("btn"), { key: "k", code: "KeyK", ctrlKey: true });
    press($("btn"), { key: "n", code: "KeyN" });
    expect(fired).toEqual([]);
    resume();
    resume(); // idempotent
    press($("btn"), { key: "n", code: "KeyN" });
    expect(fired).toEqual(["tasks.quick-add"]);
  });
});

describe("single-key switch (WCAG 2.2 SC 2.1.4)", () => {
  it("turns off letters, symbols, Shift+letter and sequences; Ctrl/⌘ shortcuts keep working", () => {
    setup(ENTRIES);
    engine.setSingleKeyEnabled(false);
    press($("btn"), { key: "n", code: "KeyN" });
    press($("btn"), { key: "?", code: "Slash", shiftKey: true });
    press($("btn"), { key: "D", code: "KeyD", shiftKey: true });
    const g = press($("btn"), { key: "g", code: "KeyG" });
    press($("btn"), { key: "t", code: "KeyT" });
    press($("row"), { key: "j", code: "KeyJ" });
    expect(fired).toEqual([]);
    expect(g.defaultPrevented).toBe(false);
    press($("btn"), { key: "k", code: "KeyK", ctrlKey: true });
    press($("btn"), { key: "/", code: "Slash", ctrlKey: true });
    // Arrow keys are not character keys: list movement keeps working.
    press($("row"), { key: "ArrowDown", code: "ArrowDown" });
    expect(fired).toEqual(["general.palette", "general.shortcuts", "list.next"]);
  });

  it("switching it off mid-sequence cancels the sequence", () => {
    setup(ENTRIES);
    press($("btn"), { key: "g", code: "KeyG" });
    expect(pending).not.toBeNull();
    engine.setSingleKeyEnabled(false);
    expect(pending).toBeNull();
  });

  it("a person's remapped modifier shortcut keeps working with single keys off", () => {
    setup([entry("nav.tasks", ["Mod+Shift+1"]), ...ENTRIES.filter((e) => e.id !== "nav.tasks")]);
    engine.setSingleKeyEnabled(false);
    press($("btn"), { key: "!", code: "Digit1", ctrlKey: true, shiftKey: true });
    expect(fired).toEqual(["nav.tasks"]);
  });
});
