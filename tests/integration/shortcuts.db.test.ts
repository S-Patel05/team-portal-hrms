/**
 * KEY-02/03/05 against Postgres: a person's shortcut changes are stored as differences only,
 * follow them to every device (read back from the server, plus a "shortcuts.changed" ping on
 * their own channel), are private to them (another person, an admin, or someone viewing as
 * them never reads them), can't be written in a read-only session, and reserved or invalid keys
 * are refused on the server whatever the browser sends.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee } from "../helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

const state = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/platform/authz", async (orig) => ({ ...(await orig<object>()), getActor: async () => state.actor, requireActor: async () => state.actor! }));

let t: TestDb;
let svc: typeof import("@/modules/notifications-ui/shortcuts");
let actions: typeof import("@/modules/notifications-ui/shortcut-actions");
let alice: Actor;
let bob: Actor;
let admin: Actor;

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("@/modules/notifications-ui/shortcuts");
  actions = await import("@/modules/notifications-ui/shortcut-actions");
  const a = await makeEmployee({ name: "Alice Keys" });
  const b = await makeEmployee({ name: "Bob Keys" });
  const c = await makeEmployee({ name: "Ada Admin", role: "super_admin" });
  alice = await actorFor(a.id);
  bob = await actorFor(b.id);
  admin = await actorFor(c.id);
});
afterAll(() => t?.drop());

async function rowsFor(employeeId: string) {
  const { db } = await import("@/platform/db/client");
  const { shortcutOverrides } = await import("@/modules/notifications-ui/schema");
  const { eq } = await import("drizzle-orm");
  return db.select().from(shortcutOverrides).where(eq(shortcutOverrides.employeeId, employeeId));
}

describe("shortcut preferences", () => {
  it("starts at the defaults with both switches on", async () => {
    expect(await svc.getMyShortcutPrefs(alice)).toEqual({ overrides: {}, singleKey: true, hints: true });
  });

  it("stores only differences, canonicalised, and reads them back (sync across devices)", async () => {
    const prefs = await svc.saveMyShortcut(alice, { actionId: "nav.tasks", bindings: ["g  k", "mod+shift+t"] });
    // Mod+Shift+T reopens a closed tab: dropped on the server even if a browser sent it.
    expect(prefs.overrides).toEqual({ "nav.tasks": ["G K"] });
    expect(await svc.getMyShortcutPrefs(alice)).toEqual(prefs);
    // Saving the defaults again removes the row instead of storing a copy.
    await svc.saveMyShortcut(alice, { actionId: "nav.dashboard", bindings: ["G H", "G D"] });
    expect((await rowsFor(alice.employeeId)).map((r) => r.actionId)).toEqual(["nav.tasks"]);
  });

  it("an empty list means 'no shortcut'; null puts the default back", async () => {
    let p = await svc.saveMyShortcut(alice, { actionId: "create.leave", bindings: [] });
    expect(p.overrides["create.leave"]).toEqual([]);
    p = await svc.saveMyShortcut(alice, { actionId: "create.leave", bindings: null });
    expect(p.overrides).not.toHaveProperty("create.leave");
  });

  it("refuses keys that can't be used and unknown actions", async () => {
    await expect(svc.saveMyShortcut(alice, { actionId: "nav.chat", bindings: ["Mod+W"] })).rejects.toThrow(/can’t be used/);
    await expect(svc.saveMyShortcut(alice, { actionId: "nope.nothing", bindings: ["G X"] })).rejects.toThrow(/doesn’t exist/);
    // Unsafe keys (Tab, Escape on their own; Alt chords) are refused on the server too.
    await expect(svc.saveMyShortcut(alice, { actionId: "nav.chat", bindings: ["Tab"] })).rejects.toThrow(/can’t be used/);
    await expect(svc.saveMyShortcut(alice, { actionId: "nav.chat", bindings: ["Alt+X"] })).rejects.toThrow(/can’t be used/);
    expect((await svc.getMyShortcutPrefs(alice)).overrides).not.toHaveProperty("nav.chat");
  });

  it("refuses two actions on one key, on either platform, unless the keys are moved in the same save", async () => {
    // nav.tasks has G K now: giving it to Chat as well would leave registry order to decide.
    await expect(svc.saveMyShortcut(alice, { actionId: "nav.chat", bindings: ["G K"] })).rejects.toThrow(/would use the same keys/);
    // G alone would swallow every G then … sequence.
    await expect(svc.saveMyShortcut(alice, { actionId: "nav.chat", bindings: ["G"] })).rejects.toThrow(/would use the same keys/);
    // ⌃I on a Mac is Ctrl+I on Windows, the same as Mod+I there.
    await svc.saveMyShortcut(alice, { actionId: "nav.eod", bindings: ["Mod+I"] });
    await expect(svc.saveMyShortcut(alice, { actionId: "nav.chat", bindings: ["Ctrl+I"] })).rejects.toThrow(/would use the same keys/);
    await svc.saveMyShortcut(alice, { actionId: "nav.eod", bindings: null });
    expect((await svc.getMyShortcutPrefs(alice)).overrides).toEqual({ "nav.tasks": ["G K"] });
  });

  it("'Use it here instead' moves keys from another action in the same save", async () => {
    const p = await svc.saveMyShortcut(alice, { actionId: "create.task", bindings: ["G K"], others: { "nav.tasks": [] } });
    expect(p.overrides).toMatchObject({ "create.task": ["G K"], "nav.tasks": [] });
  });

  it("is private: other people (including admins) only ever read their own", async () => {
    expect(await svc.getMyShortcutPrefs(bob)).toEqual({ overrides: {}, singleKey: true, hints: true });
    expect((await svc.getMyShortcutPrefs(admin)).overrides).toEqual({});
    await svc.saveMyShortcut(bob, { actionId: "nav.tasks", bindings: ["G Y"] });
    expect((await svc.getMyShortcutPrefs(alice)).overrides["nav.tasks"]).toEqual([]);
    // The action layer takes no employee id at all: it always acts on the signed-in person.
    state.actor = bob;
    const r = await actions.getMyShortcutsAction({});
    expect(r.ok && r.data.overrides).toEqual({ "nav.tasks": ["G Y"] });
    state.actor = null;
  });

  it("someone viewing as a person sees the defaults and cannot change anything", async () => {
    const viewAs: Actor = { ...alice, readOnly: true, impersonator: { employeeId: admin.employeeId, name: admin.name } };
    expect(await svc.getMyShortcutPrefs(viewAs)).toEqual({ overrides: {}, singleKey: true, hints: true });
    await expect(svc.saveMyShortcut(viewAs, { actionId: "nav.tasks", bindings: ["G Z"] })).rejects.toThrow();
    await expect(svc.resetMyShortcuts(viewAs)).rejects.toThrow();
    await expect(svc.setMyShortcutSwitches(viewAs, { singleKey: false })).rejects.toThrow();
    state.actor = viewAs;
    const r = await actions.saveMyShortcutAction({ actionId: "nav.tasks", bindings: ["G Z"] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("READ_ONLY");
    state.actor = null;
    expect((await svc.getMyShortcutPrefs(alice)).overrides["create.task"]).toEqual(["G K"]);
  });

  it("the single-key switch and hints switch are saved per person and survive a reset", async () => {
    let p = await svc.setMyShortcutSwitches(alice, { singleKey: false });
    expect(p).toMatchObject({ singleKey: false, hints: true });
    p = await svc.setMyShortcutSwitches(alice, { hints: false });
    expect(p).toMatchObject({ singleKey: false, hints: false });
    expect((await svc.getMyShortcutPrefs(bob)).singleKey).toBe(true);
    p = await svc.resetMyShortcuts(alice);
    expect(p).toEqual({ overrides: {}, singleKey: false, hints: false });
    expect(await rowsFor(alice.employeeId)).toEqual([]);
    // Bob's change is untouched by Alice's reset.
    expect((await svc.getMyShortcutPrefs(bob)).overrides).toEqual({ "nav.tasks": ["G Y"] });
  });

  it("import replaces everything with the validated file contents", async () => {
    await svc.saveMyShortcut(alice, { actionId: "nav.chat", bindings: ["G M"] });
    // A file that puts Dashboard on C T, which "New action item" keeps, is refused as a whole.
    await expect(svc.importMyShortcuts(alice, { overrides: { "nav.dashboard": ["C T"] } })).rejects.toThrow(/would use the same keys/);
    expect((await svc.getMyShortcutPrefs(alice)).overrides).toEqual({ "nav.chat": ["G M"] });
    const p = await svc.importMyShortcuts(alice, { overrides: { "nav.leave": ["Mod+Shift+L", "Mod+N"], "general.theme": ["Shift+D"], "ghost.action": ["G Q"] }, singleKey: true });
    expect(p).toEqual({ overrides: { "nav.leave": ["Mod+Shift+L"] }, singleKey: true, hints: false });
  });

  it("tells the person's other tabs and devices (ids only) when something changes", async () => {
    const { Client } = await import("pg");
    const { REALTIME_PG_CHANNEL } = await import("@/platform/realtime/publish");
    const listener = new Client({ connectionString: t.url });
    await listener.connect();
    const got: string[] = [];
    listener.on("notification", (n) => got.push(n.payload ?? ""));
    await listener.query(`LISTEN ${REALTIME_PG_CHANNEL}`);
    await svc.setMyShortcutSwitches(alice, { hints: true });
    const deadline = Date.now() + 3000;
    while (!got.some((g) => g.includes("shortcuts.changed")) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
    await listener.end();
    const msg = got.find((g) => g.includes("shortcuts.changed"));
    expect(msg).toBeDefined();
    expect(msg).toContain(alice.employeeId);
    expect(msg).not.toContain("Mod+Shift+L");
  });
});
