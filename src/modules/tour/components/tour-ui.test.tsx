// @vitest-environment jsdom
/**
 * The tour's UI: a coach mark is a labelled, non-modal dialog that takes focus, moves with the
 * arrow keys, stops with Esc, falls back to a centred card when its element is missing, and never
 * blocks the page (only the card takes pointer events). The offer card never takes focus. Empty
 * states render their teaching sentence and one action.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Compass } from "lucide-react";
import Link from "next/link";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams() }));

import { EmptyState } from "@/components/shell/empty-state";
import { tourById } from "../tours";
import { TourOffer } from "./tour-offer";
import { TourOverlay } from "./tour-overlay";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  globalThis.CSS ??= { escape: (s: string) => s } as unknown as typeof CSS;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);

const basics = tourById("basics")!;

function renderStep(index: number, extra: Partial<Parameters<typeof TourOverlay>[0]> = {}) {
  const handlers = { onNext: vi.fn(), onBack: vi.fn(), onExit: vi.fn(), onStartNext: vi.fn() };
  const utils = render(
    <TourOverlay tour={basics} step={basics.steps[index]!} index={index} total={basics.steps.length} waitForPage={false} nextTour={null} {...handlers} {...extra} />,
  );
  return { ...utils, ...handlers };
}

describe("coach mark", () => {
  it("a centred step is a labelled non-modal dialog with its words and progress", async () => {
    renderStep(0);
    const dialog = await screen.findByRole("dialog", { name: "Welcome to Team Portal" });
    expect(dialog.getAttribute("aria-modal")).toBe("false");
    expect(dialog.textContent).toContain("Press Esc to stop");
    expect(screen.getByText(/Step 1 of/)).toBeTruthy();
    // No Back on the first step; Next is there.
    expect(screen.queryByRole("button", { name: /Back/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Next/ })).toBeTruthy();
    // Only the card takes pointer events: the page underneath stays usable.
    expect(dialog.closest("[data-tour-overlay]")?.className).toContain("pointer-events-none");
    expect(dialog.className).toContain("pointer-events-auto");
  });

  it("arrow keys move, Esc stops and keeps the place", async () => {
    const h = renderStep(2);
    await screen.findByRole("dialog");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(h.onNext).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(h.onBack).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(h.onExit).toHaveBeenCalledTimes(1);
  });

  it("keys typed into a field are left alone", async () => {
    const h = renderStep(2);
    await screen.findByRole("dialog");
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: "ArrowRight" });
    expect(h.onNext).not.toHaveBeenCalled();
    input.remove();
  });

  it("finds its element by data-tour and falls back to a centred card when it is missing", async () => {
    vi.useFakeTimers();
    try {
      // The sidebar step: no sidebar in this document, so after the search window it is centred.
      renderStep(1);
      const card = document.querySelector("[data-tour-card]")!;
      expect(card.className).toContain("invisible");
      await act(async () => {
        vi.advanceTimersByTime(3000);
      });
      expect(card.className).not.toContain("invisible");
      expect(screen.getByRole("dialog", { name: "Every page, in daily order" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("the last step says Done and can chain to the next tour", async () => {
    const workday = tourById("workday")!;
    const last = basics.steps.length - 1;
    const h = renderStep(last, { nextTour: workday });
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: `Next tour: ${workday.title}` }));
    expect(h.onStartNext).toHaveBeenCalledWith("workday");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(h.onNext).toHaveBeenCalled();
  });
});

describe("tour offer", () => {
  it("welcomes by name, offers to start or wait, and takes no focus", () => {
    const start = vi.fn();
    const later = vi.fn();
    render(<TourOffer tour={basics} steps={11} welcome firstName="Morgan" onStart={start} onLater={later} />);
    expect(screen.getByRole("region", { name: "Tour offer" }).textContent).toContain("Welcome, Morgan. Take a 2-minute tour?");
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(later).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Start the tour" }));
    expect(start).toHaveBeenCalled();
  });

  it("offers to resume a stopped tour at its step", () => {
    render(<TourOffer tour={basics} steps={11} resumeAt={3} firstName="Ravi" onStart={vi.fn()} onLater={vi.fn()} />);
    expect(screen.getByRole("region", { name: "Resume the tour" }).textContent).toContain("stopped at step 4 of 11");
  });
});

describe("empty states teach", () => {
  it("renders what will appear, why, and one first action", () => {
    render(
      <EmptyState
        icon={Compass}
        title="No clients yet."
        description="Add your first client to start a Blueprint."
        action={<Link href="/clients?new=client">Add a client</Link>}
      />,
    );
    expect(screen.getByRole("heading", { name: "No clients yet." })).toBeTruthy();
    expect(screen.getByText("Add your first client to start a Blueprint.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add a client" }).getAttribute("href")).toBe("/clients?new=client");
  });
});
