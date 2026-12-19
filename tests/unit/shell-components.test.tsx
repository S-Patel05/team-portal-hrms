// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MoneyText } from "@/components/shell/money-text";
import { StatusBadge, toneForStatus } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { EmptyState } from "@/components/shell/empty-state";

describe("shell components", () => {
  it("renders money exactly from minor units", () => {
    render(<MoneyText value={{ amount: 100050, currency: "USD" }} />);
    expect(screen.getByText("$1,000.50")).toBeTruthy();
  });

  it("maps workflow statuses to tones and keeps a text label", () => {
    expect(toneForStatus("approved")).toBe("success");
    expect(toneForStatus("rejected")).toBe("danger");
    render(<StatusBadge status="in_review" />);
    expect(screen.getByText("In review")).toBeTruthy();
  });

  it("formats times in the requested zone with a second zone", () => {
    render(<DateTimeText value="2026-11-24T04:00:00Z" timeZone="Asia/Karachi" format="time" showZone alsoIn="America/New_York" />);
    const el = screen.getByText(/9:00 AM PKT/);
    expect(el.textContent).toContain("11:00 PM EST");
  });

  it("empty states explain what will appear", () => {
    render(<EmptyState title="No leave requests yet" description="Requests you submit will show here." />);
    expect(screen.getByRole("heading", { name: "No leave requests yet" })).toBeTruthy();
  });
});
