// @vitest-environment jsdom
/**
 * Design system v3 foundation (IMPLEMENTATION-PLAN P1/P2): formats, preference resolution, the shell's
 * pure rules and the primitives' contracts. Behaviour only; looks are checked by the screenshot book.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { fmtClock, fmtHm, fmtListDay, fmtLongDay, greetingFor } from "@/platform/time/display";
import { fmtMoneyCode } from "@/platform/money/display";
import { CountBadge, formatCount } from "@/components/shell/count-badge";
import { StatusBadge } from "@/components/shell/status-badge";
import { RouteLine } from "@/components/shell/route-line";
import { UserAvatar } from "@/components/shell/user-avatar";
import { applyUiPrefs, DEFAULT_UI_PREFS, UI_PREFS_KEY, UI_PREFS_SCRIPT } from "@/components/shell/ui-prefs";
import { gettingStartedFor, isSeen } from "@/components/shell/getting-started";
import { activeNavHref, visibleNav } from "@/config/nav";
import { employeeHeroKind } from "@/modules/dashboards/hero-state";
import type { ClockStateDTO } from "@/modules/attendance/dto";
import { ROLE_PERMISSIONS } from "@/platform/authz/permissions";

afterEach(() => {
  cleanup();
  for (const a of ["data-contrast", "data-text", "data-motion", "data-celebrate"]) document.documentElement.removeAttribute(a);
  localStorage.clear();
});

const PKT = "Asia/Karachi";

describe("v3 display formats (DIRECTION-V3 §10)", () => {
  it("durations read 4h 08m and 45m", () => {
    expect(fmtHm(248)).toBe("4h 08m");
    expect(fmtHm(45)).toBe("45m");
    expect(fmtHm(-3)).toBe("0m");
  });

  it("times are 12-hour in the viewer's zone", () => {
    expect(fmtClock("2026-11-25T04:04:00Z", PKT)).toBe("9:04 AM");
    expect(fmtClock("2026-11-25T13:00:00Z", PKT)).toBe("6:00 PM");
  });

  it("dates read Tue 2 Dec in lists and Wednesday, 25 November under the greeting", () => {
    expect(fmtListDay("2026-12-02T10:00:00Z", PKT)).toBe("Wed 2 Dec");
    expect(fmtLongDay("2026-11-25T10:00:00Z", PKT)).toBe("Wednesday, 25 November");
  });

  it("greets from the viewer's LOCAL clock, never good morning in the afternoon", () => {
    expect(greetingFor("Ivy", new Date("2026-11-25T08:12:00Z"), PKT)).toBe("Good afternoon, Ivy"); // 1:12 PM PKT
    expect(greetingFor("Morgan", new Date("2026-11-25T08:12:00Z"), "America/New_York")).toBe("Hello, Morgan"); // 3:12 AM ET
    expect(greetingFor("Ivy", new Date("2026-11-25T04:00:00Z"), PKT)).toBe("Good morning, Ivy");
    expect(greetingFor("Ivy", new Date("2026-11-25T13:30:00Z"), PKT)).toBe("Good evening, Ivy");
  });

  it("money always carries its code; rupees drop .00 but keep paisa", () => {
    expect(fmtMoneyCode({ amount: 125000, currency: "USD" })).toBe("USD 1,250.00");
    expect(fmtMoneyCode({ amount: 34837500, currency: "PKR" })).toBe("PKR 348,375");
    expect(fmtMoneyCode({ amount: 34837550, currency: "PKR" })).toBe("PKR 348,375.50");
  });
});

describe("Appearance preferences resolve before paint (DESIGN-TOKENS §4.1)", () => {
  it("the inline script applies the cached High contrast, Large text, Reduce motion and celebrations", () => {
    localStorage.setItem(UI_PREFS_KEY, JSON.stringify({ contrast: "more", textSize: "large", motion: "reduce", celebrations: "off" }));
    new Function(UI_PREFS_SCRIPT)();
    const d = document.documentElement;
    expect(d.getAttribute("data-contrast")).toBe("more");
    expect(d.getAttribute("data-text")).toBe("large");
    expect(d.getAttribute("data-motion")).toBe("reduce");
    expect(d.getAttribute("data-celebrate")).toBe("off");
  });

  it("defaults leave the document untouched, and applyUiPrefs removes what was turned off", () => {
    new Function(UI_PREFS_SCRIPT)();
    expect(document.documentElement.hasAttribute("data-text")).toBe(false);
    applyUiPrefs({ ...DEFAULT_UI_PREFS, textSize: "large", contrast: "more" });
    expect(document.documentElement.getAttribute("data-text")).toBe("large");
    applyUiPrefs(DEFAULT_UI_PREFS);
    expect(document.documentElement.hasAttribute("data-text")).toBe(false);
    expect(document.documentElement.hasAttribute("data-contrast")).toBe(false);
  });
});

describe("primitives", () => {
  it("count badges cap at 99+ and render nothing at zero", () => {
    expect(formatCount(5)).toBe("5");
    expect(formatCount(120)).toBe("99+");
    const { container } = render(<CountBadge count={0} />);
    expect(container.textContent).toBe("");
    render(<CountBadge count={140} />);
    expect(screen.getByText("99+")).toBeTruthy();
  });

  it("status badges keep the word and map v2 tones onto the six v3 tones", () => {
    render(<StatusBadge tone="warning">Waiting for Leah</StatusBadge>);
    const badge = screen.getByText("Waiting for Leah");
    expect(badge.getAttribute("data-tone")).toBe("wait");
    render(<StatusBadge status="approved" />);
    expect(screen.getByText("Approved").getAttribute("data-tone")).toBe("ok");
  });

  it("avatars under 26px show no initials (the name sits beside them)", () => {
    const { container } = render(<UserAvatar name="Ivy Adeyemi" size="2xs" />);
    expect(container.textContent).toBe("");
    render(<UserAvatar name="Ivy Adeyemi" size="sm" />);
    expect(screen.getByText("IA")).toBeTruthy();
  });

  it("the route line says each station's state in words, not only in shape", () => {
    render(
      <RouteLine
        orientation="horizontal"
        label="Your day"
        stations={[
          { key: "in", name: "Clocked in", when: "9:04 AM", state: "done" },
          { key: "now", name: "Now", state: "now" },
          { key: "eod", name: "End-of-day report", when: "Due 6:00 PM", state: "todo" },
        ]}
      />,
    );
    const list = screen.getByRole("list", { name: "Your day" });
    expect(list.textContent).toContain("Done: Clocked in");
    expect(list.textContent).toContain("Still to come: End-of-day report");
    expect(list.querySelector("[aria-current=step]")?.textContent).toContain("Now");
  });
});

describe("shell rules", () => {
  const perms = (role: keyof typeof ROLE_PERMISSIONS) => Object.keys(ROLE_PERMISSIONS[role]);

  it("the sidebar opens with the daily four and hides groups a role cannot use", () => {
    const employee = visibleNav(perms("employee"));
    // The daily group: the four daily surfaces, then the person's private My space (ME-01).
    expect(employee[0]!.items.map((i) => i.title)).toEqual(["Home", "Inbox", "My work", "Chat", "My space"]);
    expect(employee.some((s) => s.id === "admin")).toBe(false);
    const admin = visibleNav(perms("super_admin"));
    expect(admin.some((s) => s.id === "admin")).toBe(true);
  });

  it("approvals and notifications light up Inbox", () => {
    expect(activeNavHref("/approvals")).toBe("/inbox");
    expect(activeNavHref("/notifications")).toBe("/inbox");
    expect(activeNavHref("/timesheets")).toBe("/attendance");
    expect(activeNavHref("/leave/calendar")).toBe("/leave/calendar");
  });

  it("Getting started lists only steps the person can open, keyboard steps only on keyboards", () => {
    const employee = gettingStartedFor("employee", perms("employee"));
    expect(employee[0]!.id).toBe("appearance");
    expect(employee.every((i) => !i.keyboardOnly)).toBe(true);
    const managerTouch = gettingStartedFor("manager", perms("manager"), false);
    expect(managerTouch.some((i) => i.id === "shortcuts")).toBe(false);
  });

  it("a step ticks when its page was opened (sub-pages count, other views do not)", () => {
    const leave = { id: "leave" as const, title: "", hint: "", href: "/leave", seen: ["/leave"] };
    expect(isSeen(leave, ["/leave/requests/abc"])).toBe(true);
    expect(isSeen(leave, ["/leaves"])).toBe(false);
    const delegation = { id: "delegation" as const, title: "", hint: "", href: "/approvals?tab=delegation", seen: ["/approvals?tab=delegation"] };
    expect(isSeen(delegation, ["/approvals"])).toBe(false);
    expect(isSeen(delegation, ["/approvals?tab=delegation"])).toBe(true);
  });
});

describe("employee hero state (SURFACE-GUIDE §3.1)", () => {
  const now = new Date("2026-11-25T08:12:00Z"); // 1:12 PM PKT
  const base: ClockStateDTO = {
    employeeId: "e1",
    timezone: PKT,
    nowIso: now.toISOString(),
    workDate: "2026-11-25",
    defaultMode: "office",
    open: null,
    workedMinutesToday: 0,
    closedWorkedMinutes: 0,
    sessionsToday: [],
    shift: { name: "Day", timezone: PKT, startIso: "2026-11-25T04:00:00Z", endIso: "2026-11-25T13:00:00Z", startLocal: "09:00", endLocal: "18:00", isShiftDay: true },
    lastClockOutIso: null,
    readOnly: false,
  };
  const open = { id: "s1", clockInAt: "2026-11-25T04:04:00Z", workMode: "office" as const, lateMinutes: 4, openBreak: null, breakMinutesSoFar: 0 };

  it("not clocked in during the shift comes first, even with a slip waiting", () => {
    expect(employeeHeroKind({ s: base, eodOpen: true, slipWaiting: true }, now)).toBe("clock-in");
  });
  it("then the salary question, then a break, then the report near shift end", () => {
    expect(employeeHeroKind({ s: { ...base, open }, eodOpen: true, slipWaiting: true }, now)).toBe("salary");
    expect(employeeHeroKind({ s: { ...base, open: { ...open, openBreak: { kind: "prayer", startedAt: "2026-11-25T08:00:00Z" } } }, eodOpen: true, slipWaiting: false }, now)).toBe("break");
    expect(employeeHeroKind({ s: { ...base, open }, eodOpen: true, slipWaiting: false }, new Date("2026-11-25T12:20:00Z"))).toBe("report");
    expect(employeeHeroKind({ s: { ...base, open }, eodOpen: true, slipWaiting: false }, now)).toBe("working");
  });
  it("after clock-out: the report if it is still open, otherwise done for today", () => {
    const out = { ...base, lastClockOutIso: "2026-11-25T13:02:00Z", sessionsToday: [{ id: "s1", clockInAt: open.clockInAt, clockOutAt: "2026-11-25T13:02:00Z", status: "closed" }] };
    expect(employeeHeroKind({ s: out, eodOpen: true, slipWaiting: false }, now)).toBe("report");
    expect(employeeHeroKind({ s: out, eodOpen: false, slipWaiting: false }, now)).toBe("done");
  });
  it("no shift today, and a shift that starts later, have their own sentences", () => {
    expect(employeeHeroKind({ s: { ...base, shift: { ...base.shift!, isShiftDay: false } }, eodOpen: false, slipWaiting: false }, now)).toBe("day-off");
    expect(employeeHeroKind({ s: base, eodOpen: false, slipWaiting: false }, new Date("2026-11-25T01:00:00Z"))).toBe("later");
  });
});
