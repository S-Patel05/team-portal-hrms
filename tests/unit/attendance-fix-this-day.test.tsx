// @vitest-environment jsdom
/**
 * "Fix this day" on the attendance list opens its sheet (E8). The trigger is passed through
 * `SheetTrigger asChild`, so the button must forward what Slot injects (onClick, ref, aria-*).
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/attendance" }));
vi.mock("@/modules/attendance/actions", () => ({ requestCorrectionAction: vi.fn() }));

import { RecentSessionsTable, type RecentSessionRowDTO } from "@/modules/attendance/components/recent-sessions-table";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
});

afterEach(cleanup);

const row = (over: Partial<RecentSessionRowDTO> = {}): RecentSessionRowDTO => ({
  id: "s1",
  workDate: "2026-11-25",
  clockInAt: "2026-11-25T04:00:00.000Z",
  clockOutAt: null,
  nextDay: false,
  breakMinutes: 0,
  workedMinutes: 0,
  workMode: "remote",
  correctable: true,
  status: "incomplete",
  flags: { missingClockOut: true },
  ...over,
});

describe("Fix this day", () => {
  it.each([
    ["a day with no clock-out", row()],
    ["a closed day", row({ status: "closed", clockOutAt: "2026-11-25T13:00:00.000Z", workedMinutes: 540, flags: {} })],
  ])("opens the sheet for %s", (_label, r) => {
    render(<RecentSessionsTable rows={[r]} timezone="Asia/Karachi" timezoneLabel="PKT" maxDate="2026-11-26" empty={null} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    const [btn] = screen.getAllByRole("button", { name: /^Fix Wed 25 Nov/ });
    fireEvent.click(btn!);
    expect(screen.getByRole("dialog", { name: "Fix this day" })).toBeTruthy();
  });
});
