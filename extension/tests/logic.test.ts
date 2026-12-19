import { describe, expect, it } from "vitest";
import type { NotificationsResponse, SummaryResponse } from "@kw/contract";
import { badgeTextFor, badgeView, iconPaths } from "@/lib/badge";
import { draftFromMenu, draftFromTab, isCapturableUrl, titleFromUrl } from "@/lib/capture";
import { ApiError, messageOf } from "@/lib/errors";
import { addDays, earliestLeaveStart, formatDay, formatDuration, formatRelative, formatTime, todayIn } from "@/lib/format";
import { MAX_RAISED, planFresh } from "@/lib/notify";
import { escapeXml, resolveOmnibox, suggestionsFor } from "@/lib/omnibox";
import { base64url, challengeFor, createState, createVerifier } from "@/lib/pkce";
import { isAllowedPortalOrigin, managedOrigin, portalOrigin, portalUrl } from "@/lib/portal";
import { INTENT_MAX_AGE_MS, INTENT_PAGE_WINDOW_MS, isFreshClockIntent } from "@/lib/storage";

describe("PKCE", () => {
  it("matches RFC 7636 appendix B", async () => {
    expect(await challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
  it("makes 43-character verifiers and URL-safe states the portal accepts", () => {
    const v = createVerifier();
    expect(v).toMatch(/^[A-Za-z0-9._~-]{43,128}$/);
    expect(createVerifier()).not.toBe(v);
    expect(createState()).toMatch(/^[A-Za-z0-9._~-]{8,128}$/);
    expect(base64url(new Uint8Array([251, 255]))).toBe("-_8");
  });
});

describe("portal environments (EXT-11)", () => {
  it("production builds only know the production portal", () => {
    expect(portalOrigin({ portal: "local", localPort: 3943 }, false)).toBe("https://portal.example.com");
    expect(isAllowedPortalOrigin("http://localhost:3943", false)).toBe(false);
    expect(isAllowedPortalOrigin("https://portal.example.com", false)).toBe(true);
  });
  it("development builds may use any localhost port", () => {
    expect(portalOrigin({ portal: "local", localPort: 3943 }, true)).toBe("http://localhost:3943");
    expect(portalOrigin({ portal: "local", localPort: 80 }, true)).toBe("http://localhost:3943");
    expect(isAllowedPortalOrigin("http://localhost:4100", true)).toBe(true);
    expect(isAllowedPortalOrigin("http://127.0.0.1:4100", true)).toBe(false);
    expect(isAllowedPortalOrigin("https://evil.example.com", true)).toBe(false);
  });
  it("accepts an admin-pinned portal only when this build allows it", () => {
    expect(managedOrigin("https://portal.example.com/whatever", false)).toBe("https://portal.example.com");
    expect(managedOrigin("https://elsewhere.example.com", false)).toBeNull();
    expect(managedOrigin(42, false)).toBeNull();
  });
  it("opens portal paths only", () => {
    expect(portalUrl("http://localhost:3943", "/tasks/1")).toBe("http://localhost:3943/tasks/1");
    expect(portalUrl("http://localhost:3943", "//evil.example.com")).toBe("http://localhost:3943/dashboard");
    expect(portalUrl("http://localhost:3943", "javascript:alert(1)")).toBe("http://localhost:3943/dashboard");
  });
});

type Note = NotificationsResponse["items"][number];
const note = (id: string, createdAt: string, read = false): Note => ({
  id,
  type: "approval.decided",
  category: "approvals",
  title: `Note ${id}`,
  body: null,
  href: "/leave/requests/1",
  createdAt,
  read,
  actorName: "Leah F",
});

describe("desktop notifications (EXT-07)", () => {
  it("never raises what was already unread when the browser connected", () => {
    const plan = planFresh({ since: null, seen: [] }, [note("a", "2026-11-25T08:00:00.000Z")], "2026-11-25T09:00:00.000Z");
    expect(plan.raise).toEqual([]);
    expect(plan.next).toEqual({ since: "2026-11-25T09:00:00.000Z", seen: ["a"] });
  });
  it("raises each new one once, newest first, at most three plus a summary", () => {
    const state = { since: "2026-11-25T09:00:00.000Z", seen: ["a"] };
    const items = ["b", "c", "d", "e", "f"].map((id, i) => note(id, `2026-11-25T09:0${i + 1}:00.000Z`));
    const plan = planFresh(state, [note("a", "2026-11-25T08:00:00.000Z"), ...items, note("old", "2026-11-25T08:30:00.000Z")], "2026-11-25T09:10:00.000Z");
    expect(plan.raise.map((n) => n.id)).toEqual(["f", "e", "d"]);
    expect(plan.raise).toHaveLength(MAX_RAISED);
    expect(plan.more).toBe(2);
    expect(plan.next.seen.slice(0, 5).sort()).toEqual(["b", "c", "d", "e", "f"]);
    const again = planFresh(plan.next, items, "2026-11-25T09:11:00.000Z");
    expect(again.raise).toEqual([]);
  });
  it("skips notifications that are already read", () => {
    const plan = planFresh({ since: "2026-11-25T09:00:00.000Z", seen: [] }, [note("r", "2026-11-25T09:05:00.000Z", true)], "x");
    expect(plan.raise).toEqual([]);
  });
});

describe("toolbar badge and icon", () => {
  const summary = (over: Partial<SummaryResponse>): SummaryResponse => ({
    notificationsUnread: 2,
    approvalsWaiting: 1,
    chatUnread: 0,
    clock: { state: "in", since: "2026-11-25T04:00:00.000Z", workedMinutesToday: 192 },
    status: null,
    badgeText: "3",
    tooltip: "Team Portal: clocked in 3h 12m · 2 unread · 1 to approve",
    generatedAt: "2026-11-25T07:12:00.000Z",
    ...over,
  });
  it("counts unread notifications plus approvals, capped at 99+", () => {
    expect(badgeTextFor(0, 0)).toBe("");
    expect(badgeTextFor(5, null)).toBe("5");
    expect(badgeTextFor(90, 20)).toBe("99+");
  });
  it("shows the clock state on the icon and spells it out in the tooltip", () => {
    expect(badgeView(summary({}), true)).toEqual({ text: "3", title: "Team Portal: clocked in 3h 12m · 2 unread · 1 to approve", icon: "in" });
    expect(badgeView(summary({ clock: { state: "on_break", since: null, workedMinutesToday: 0 } }), true).icon).toBe("break");
    expect(badgeView(summary({ clock: null }), true).icon).toBe("out");
    expect(badgeView(null, false)).toEqual({ text: "", title: "Team Portal: not connected. Click to connect.", icon: "off" });
    expect(iconPaths("in")).toEqual({ "16": "/icon/state-in-16.png", "32": "/icon/state-in-32.png" });
  });
});

describe("page capture drafts (EXT-04)", () => {
  it("uses the page title and URL", () => {
    const d = draftFromTab({ url: "https://example.com/docs/a", title: "  Docs   A " }, "shortcut", 1);
    expect(d).toEqual({ url: "https://example.com/docs/a", title: "Docs A", selection: null, source: "shortcut", at: 1 });
  });
  it("uses selected text as the title and keeps it as a note", () => {
    const d = draftFromMenu({ pageUrl: "https://example.com/p", selectionText: "Send the April invoice to the client" }, { title: "Page" }, 1);
    expect(d.title).toBe("Send the April invoice to the client");
    expect(d.selection).toBe("Send the April invoice to the client");
    expect(d.url).toBe("https://example.com/p");
  });
  it("saves a right-clicked link with a readable title", () => {
    const d = draftFromMenu({ pageUrl: "https://example.com/", linkUrl: "https://www.example.org/specs/v3/" }, { title: "Home" }, 1);
    expect(d).toMatchObject({ url: "https://www.example.org/specs/v3/", title: "example.org/specs/v3", selection: null });
  });
  it("only web pages can be saved", () => {
    expect(isCapturableUrl("chrome://extensions")).toBe(false);
    expect(isCapturableUrl("file:///tmp/a.pdf")).toBe(false);
    expect(draftFromTab({ url: "chrome://newtab", title: "New Tab" }, "panel").url).toBeNull();
    expect(titleFromUrl("not a url")).toBe("not a url");
  });
});

describe("address bar keyword (tp)", () => {
  it("suggests pages and a search", () => {
    const s = suggestionsFor("lea");
    expect(s[0]).toEqual({ content: "open:/leave", description: "Open <match>Leave</match> in Team Portal" });
    expect(s.at(-1)).toEqual({ content: "search:lea", description: "Search tasks for <match>lea</match>" });
    expect(suggestionsFor("")).toHaveLength(5);
  });
  it("escapes what the person typed", () => {
    expect(escapeXml(`<b>"x" & 'y'</b>`)).toBe("&lt;b&gt;&quot;x&quot; &amp; &apos;y&apos;&lt;/b&gt;");
    expect(suggestionsFor("<script>").at(-1)!.description).toContain("&lt;script&gt;");
  });
  it("resolves to portal paths", () => {
    expect(resolveOmnibox("open:/approvals")).toBe("/approvals");
    expect(resolveOmnibox("open:/not-a-page")).toBe("/tasks?q=open%3A%2Fnot-a-page");
    expect(resolveOmnibox("search:april invoice")).toBe("/tasks?q=april%20invoice");
    expect(resolveOmnibox("Leave")).toBe("/leave");
    expect(resolveOmnibox("eod")).toBe("/eod");
    expect(resolveOmnibox("")).toBe("/dashboard");
  });
});

describe("plain dates and times", () => {
  it("formats durations, days and times without month-first numerals", () => {
    expect(formatDuration(192)).toBe("3h 12m");
    expect(formatDuration(45)).toBe("45m");
    expect(formatDuration(-5)).toBe("0m");
    expect(formatDay("2026-12-01")).toBe("Tue 1 Dec");
    expect(formatTime("2026-11-25T04:02:00.000Z", "Asia/Karachi")).toBe("9:02 AM");
    expect(todayIn("Asia/Karachi", new Date("2026-11-25T20:00:00.000Z"))).toBe("2026-11-26");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("starts a leave request on the first day the notice period allows, off weekends", () => {
    expect(earliestLeaveStart("2026-11-25", 3)).toBe("2026-11-30"); // Sat 28 -> Mon 30
    expect(earliestLeaveStart("2026-11-25", 0)).toBe("2026-11-25");
    expect(earliestLeaveStart("2026-11-27", 1)).toBe("2026-11-30"); // Sat 28 -> Mon 30
  });
  it("says how long ago in words", () => {
    const now = Date.parse("2026-11-25T10:00:00.000Z");
    expect(formatRelative("2026-11-25T09:59:40.000Z", now, "UTC")).toBe("just now");
    expect(formatRelative("2026-11-25T09:15:00.000Z", now, "UTC")).toBe("45 min ago");
    expect(formatRelative("2026-11-25T07:00:00.000Z", now, "UTC")).toBe("3 h ago");
    expect(formatRelative("2026-11-24T07:00:00.000Z", now, "UTC")).toBe("Yesterday");
    expect(formatRelative("2026-11-20T07:00:00.000Z", now, "UTC")).toBe("Fri 20 Nov");
  });
});

describe("error messages", () => {
  it("prefers the server's sentence and falls back to plain words", () => {
    expect(messageOf(new ApiError("domain", "That would take you below zero."))).toBe("That would take you below zero.");
    expect(messageOf(new ApiError("offline", ""))).toMatch(/internet connection/);
    expect(messageOf(new ApiError("rate_limited", "", 429, { retryAfterSeconds: 12 }))).toBe("Too many requests. Try again in 12 seconds.");
    expect(messageOf(new ApiError("internal", "stack trace here"))).toMatch(/portal’s side/);
  });
});

describe("shortcut intents (Alt+Shift+C)", () => {
  const T = 1_800_000_000_000;
  it("count from when the page started, so a slow first load does not swallow the shortcut", () => {
    // Pressed, then a cold panel took 61 s to load the clock: still handled.
    expect(isFreshClockIntent(T, T + 500, T + 61_000)).toBe(true);
    // Pressed while the page was already open.
    expect(isFreshClockIntent(T, T - 10 * 60_000, T + 1_000)).toBe(true);
  });
  it("are dropped when left long before the page started, or too long ago", () => {
    expect(isFreshClockIntent(T, T + INTENT_PAGE_WINDOW_MS + 1, T + INTENT_PAGE_WINDOW_MS + 2)).toBe(false);
    expect(isFreshClockIntent(T, T, T + INTENT_MAX_AGE_MS + 1)).toBe(false);
  });
});
