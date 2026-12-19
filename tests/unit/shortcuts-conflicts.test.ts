/**
 * KEY-02: clash detection for the recorder and imports (reserved browser/computer keys, unsafe
 * combinations, same keys, G vs G then T), and the overrides format: only differences are
 * stored, invalid or reserved keys never survive, and the export file round-trips.
 */
import { describe, expect, it } from "vitest";
import { checkBinding, type CheckAction } from "@/platform/shortcuts/conflicts";
import { parseBinding, type Binding } from "@/platform/shortcuts/keys";
import { effectiveBindings, overrideClashes, parseShortcutsFile, sameAsDefault, sanitizeOverrides, toShortcutsFile, DEFAULT_PREFS } from "@/platform/shortcuts/overrides";
import { reservedFor } from "@/platform/shortcuts/reserved";
import { shortcutAction, SHORTCUT_ACTIONS } from "@/platform/shortcuts/registry";

const b = (s: string): Binding => parseBinding(s)!;
const others: CheckAction[] = [
  { id: "nav.tasks", label: "Go to Action items", scope: "global", bindings: [b("G T")] },
  { id: "general.palette", label: "Search or run a command", scope: "global", bindings: [b("Mod+K")] },
  { id: "list.next", label: "Move to the next row", scope: "list", bindings: [b("J")] },
  { id: "tasks.quick-add", label: "Add an action item here", scope: "global", bindings: [b("N")] },
];
const target: { id: string; scope: "global" | "list" } = { id: "create.leave", scope: "global" };
const opts = { platform: "other" as const, singleKeyEnabled: true };
const kinds = (s: string, t = target, o = opts) => checkBinding(b(s), t, others, o).problems.map((p) => `${p.severity}:${p.kind}`);
const kindsOn = (s: string, platform: "mac" | "other") => checkBinding(b(s), target, others, { platform, singleKeyEnabled: true }).problems.map((p) => `${p.severity}:${p.kind}`);

describe("checkBinding", () => {
  it("blocks keys the browser or the computer owns, naming what they do", () => {
    const c = checkBinding(b("Mod+W"), target, others, opts);
    expect(c.allowed).toBe(false);
    expect(c.problems[0]!.message).toBe("Your browser uses Ctrl+W to close the tab, so the portal can’t use it.");
    expect(kinds("Mod+T")).toContain("block:reserved");
    expect(kinds("Mod+R")).toContain("block:reserved"); // soft: people expect reload
    expect(kinds("F5")).toContain("block:reserved");
  });

  it("blocks a key that only one platform reserves, because bindings follow the person", () => {
    // ⌘Q quits the browser on a Mac; recorded on Windows it would still break the Mac.
    const c = checkBinding(b("Mod+Q"), target, others, opts);
    expect(c.allowed).toBe(false);
    expect(c.problems[0]!.message).toMatch(/^On a Mac, the browser uses ⌘Q to quit the browser/);
    expect(reservedFor(b("Mod+Q")[0]!, "other")).toBeNull();
  });

  it("blocks Alt on its own and Ctrl+Alt (AltGr), and bare navigation keys outside lists", () => {
    expect(kinds("Alt+L")).toContain("block:unsafe");
    expect(kinds("Mod+Alt+L")).toContain("block:unsafe");
    expect(kinds("Enter")).toContain("block:unsafe");
    expect(kinds("ArrowDown")).toContain("block:unsafe");
    // ...but arrows and Enter are fine for an action that only works inside a list.
    expect(kinds("ArrowDown", { id: "list.previous", scope: "list" })).toEqual([]);
  });

  it("offers to take over the same keys from another action", () => {
    const c = checkBinding(b("Mod+K"), target, others, opts);
    expect(c.allowed).toBe(true);
    expect(c.clashesWith).toEqual(["general.palette"]);
    expect(c.problems[0]!.message).toBe("Ctrl+K is already used by “Search or run a command”.");
  });

  it("treats Ctrl and Mod as the same key on Windows, not on a Mac", () => {
    expect(checkBinding(b("Ctrl+K"), target, others, opts).clashesWith).toEqual(["general.palette"]);
    // On a Mac ⌃K and ⌘K differ, but the binding follows the person to Windows, where both are Ctrl+K.
    const mac = checkBinding(b("Ctrl+K"), target, others, { ...opts, platform: "mac" });
    expect(mac.clashesWith).toEqual(["general.palette"]);
    expect(mac.problems.map((p) => p.kind)).toEqual(["other-platform"]);
    expect(mac.problems[0]!.message).toMatch(/^On Windows these keys \(Ctrl\+K\) are the same as “Search or run a command \(Ctrl\+K\)”/);
  });

  it("checks the action's own other keys: G next to its own G then T can't work", () => {
    const own: CheckAction[] = [...others, { id: "nav.dashboard", label: "Go to Dashboard", scope: "global", bindings: [b("G D")] }];
    const t = { id: "nav.dashboard", scope: "global" as const };
    const c = checkBinding(b("Q"), t, own, opts);
    expect(c.problems).toEqual([]);
    const g = checkBinding(b("G"), t, own, opts);
    expect(g.allowed).toBe(false);
    expect(g.problems.map((p) => `${p.severity}:${p.kind}`)).toContain("block:own-keys");
    // Replacing that very binding is fine.
    expect(checkBinding(b("G"), { ...t, editIndex: 0 }, own, opts).problems.map((p) => p.kind)).not.toContain("own-keys");
  });

  it("blocks built-in keys (⌘Enter sends a form) for actions that work in fields or dialogs", () => {
    const palette = { id: "general.palette", scope: "global" as const, allowInInputs: true, allowInDialogs: true };
    expect(kinds("Mod+Enter", palette)).toContain("block:built-in");
    expect(kinds("Mod+Enter")).toContain("warn:built-in");
    expect(checkBinding(b("Mod+Enter"), target, others, opts).allowed).toBe(true);
  });

  it("blocks copy, paste, undo and other keys people rely on, and keys a Mac keeps for itself", () => {
    for (const k of ["Mod+C", "Mod+V", "Mod+X", "Mod+A", "Mod+Z", "Mod+Shift+Z", "Mod+E", "F1", "F3", "F7", "Shift+F10"]) {
      for (const platform of ["mac", "other"] as const) expect(kindsOn(k, platform), `${k} on ${platform}`).toContain("block:reserved");
    }
    for (const k of ["Ctrl+ArrowLeft", "Ctrl+ArrowUp", "Mod+Ctrl+Space", "Mod+ArrowLeft", "Mod+ArrowRight", "Mod+{", "Mod+}"]) {
      expect(kindsOn(k, "mac"), k).toContain("block:reserved");
    }
    expect(checkBinding(b("Mod+C"), target, others, opts).problems[0]!.message).toBe("Your browser uses Ctrl+C to copy. To keep that working, pick other keys.");
  });

  it("detects prefix clashes both ways (G alone vs G then T; N then X vs N)", () => {
    const g = checkBinding(b("G"), target, others, opts);
    expect(g.problems.map((p) => p.kind)).toContain("prefix");
    expect(g.clashesWith).toEqual(["nav.tasks"]);
    expect(g.problems.find((p) => p.kind === "prefix")!.message).toContain("is the first key of “Go to Action items (G then T)”");
    const nx = checkBinding(b("N X"), target, others, opts);
    expect(nx.clashesWith).toEqual(["tasks.quick-add"]);
  });

  it("ignores its own current keys and actions in places that never overlap", () => {
    expect(checkBinding(b("G T"), { id: "nav.tasks", scope: "global" }, others, opts).problems).toEqual([]);
    // J in a list does not clash with another list-only J… but a global J would.
    expect(checkBinding(b("J"), { id: "list.toggle-done", scope: "list" }, others, opts).clashesWith).toEqual(["list.next"]);
    expect(checkBinding(b("J"), target, others, opts).clashesWith).toEqual(["list.next"]);
  });

  it("warns (without blocking) about Ctrl+Shift language switching and single keys being off", () => {
    expect(kinds("Mod+Shift+L")).toEqual(["warn:language-switch"]);
    expect(kinds("C L", target, { ...opts, singleKeyEnabled: false })).toEqual(["warn:single-key-off"]);
    expect(kinds("Mod+I", target, { ...opts, singleKeyEnabled: false })).toEqual([]);
  });
});

describe("overrides", () => {
  it("keeps only known actions and valid, canonical, non-reserved bindings (max 3, no repeats)", () => {
    const clean = sanitizeOverrides({
      "create.leave": ["c+l", "Mod+W", "x y z", "Mod+I", "mod+i", "Mod+Shift+E", "Mod+Shift+U"],
      "nav.tasks": [],
      "not.a-thing": ["G X"],
      "nav.chat": "G C",
      "__proto__": ["G P"],
    });
    expect(clean).toEqual({ "create.leave": ["Mod+I", "Mod+Shift+E", "Mod+Shift+U"], "nav.tasks": [] });
    // Unsafe keys are refused here too, not only in the browser (list actions may use arrows and Enter).
    expect(sanitizeOverrides({ "nav.dashboard": ["Tab"], "nav.chat": ["Alt+X"], "nav.leave": ["Escape"], "nav.eod": ["Mod+C"], "nav.tasks": ["Enter"], "list.next": ["ArrowDown"] })).toEqual({ "list.next": ["ArrowDown"] });
    // An action can't hold G next to its own G then D.
    expect(sanitizeOverrides({ "nav.dashboard": ["G D", "G", "Q"] })).toEqual({ "nav.dashboard": ["G D", "Q"] });
    expect(sanitizeOverrides(null)).toEqual({});
    expect(sanitizeOverrides([["create.leave", ["G L"]]])).toEqual({});
  });

  it("an override replaces the defaults; an empty list removes the shortcut; others keep defaults", () => {
    const eff = effectiveBindings({ "nav.tasks": ["G A"], "create.leave": [] }, "other");
    expect(eff.get("nav.tasks")).toEqual([b("G A")]);
    expect(eff.get("create.leave")).toEqual([]);
    expect(eff.get("nav.dashboard")).toEqual([b("G H"), b("G D")]);
    expect(eff.get("general.shortcuts")).toEqual([b("?"), b("Mod+/")]);
  });

  it("finds actions that would share keys after a change, on a Mac or on Windows", () => {
    expect(overrideClashes({}, SHORTCUT_ACTIONS)).toEqual([]);
    // create.task back on its usual C T, and nav.dashboard given C T as well.
    expect(overrideClashes({ "nav.dashboard": ["C T"] }, SHORTCUT_ACTIONS).map((c) => [c.a, c.b])).toEqual([["nav.dashboard", "create.task"]]);
    // Ctrl+X and ⌘X only clash on Windows.
    const both = overrideClashes({ "nav.dashboard": ["Ctrl+I"], "nav.chat": ["Mod+I"] }, SHORTCUT_ACTIONS);
    expect(both.map((c) => [c.a, c.b])).toEqual([["nav.dashboard", "nav.chat"]]);
    // Limited to the actions that changed, so an old clash elsewhere does not block a new change.
    expect(overrideClashes({ "nav.dashboard": ["C T"] }, SHORTCUT_ACTIONS, new Set(["nav.chat"]))).toEqual([]);
  });

  it("recognises a binding list equal to the defaults (so no row is stored)", () => {
    const a = shortcutAction("general.shortcuts")!;
    expect(sameAsDefault(a, ["?", "Mod+/"], "mac")).toBe(true);
    expect(sameAsDefault(a, ["Mod+/"], "mac")).toBe(false);
  });

  it("exports and imports a versioned JSON file, dropping what can't be used", () => {
    const file = toShortcutsFile({ ...DEFAULT_PREFS, singleKey: false, overrides: { "nav.tasks": ["G A"] } });
    expect(file).toEqual({ kind: "portal-keyboard-shortcuts", version: 1, singleKey: false, hints: true, overrides: { "nav.tasks": ["G A"] } });
    const back = parseShortcutsFile(JSON.stringify({ ...file, overrides: { ...file.overrides, "nav.chat": ["Mod+W"], "old.action": ["G Q"] } }));
    expect(back.ok).toBe(true);
    if (back.ok) {
      expect(back.file.overrides).toEqual({ "nav.tasks": ["G A"] }); // nav.chat keeps its default
      expect(back.file.singleKey).toBe(false);
      expect(back.skipped).toBe(2);
    }
    expect(parseShortcutsFile("not json").ok).toBe(false);
    expect(parseShortcutsFile(JSON.stringify({ kind: "other", version: 1, overrides: {} })).ok).toBe(false);
  });
});
