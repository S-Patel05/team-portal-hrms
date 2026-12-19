// @vitest-environment jsdom
/**
 * The command palette returns focus to whatever opened it (WCAG 2.4.3). It is opened through
 * context, not a Radix DialogTrigger, so without help focus would land on <body> on close.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/dashboard" }));
vi.mock("next-themes", () => ({ useTheme: () => ({ setTheme: vi.fn() }) }));
vi.mock("@/modules/palette-registry", () => ({ modulePaletteActions: [] }));
vi.mock("@/platform/auth/client", () => ({ signOut: vi.fn() }));
vi.mock("@/components/shell/actions", () => ({ searchPeople: vi.fn(async () => ({ ok: true, data: [] })) }));

import { CommandPalette } from "@/components/shell/command-palette";
import { PaletteTrigger } from "@/components/shell/palette-trigger";
import { PaletteProvider } from "@/components/shell/palette-context";

beforeAll(() => {
  // jsdom lacks these; cmdk and Radix call them.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(cleanup);

function Harness() {
  return (
    <PaletteProvider>
      <button type="button">Elsewhere</button>
      <PaletteTrigger />
      <CommandPalette permissions={[]} readOnly={false} />
    </PaletteProvider>
  );
}

describe("command palette focus", () => {
  it("names the trigger with its visible text first", () => {
    render(<Harness />);
    expect(screen.getByRole("button", { name: /^Search people, pages and requests…\s*\(command bar\)$/ })).toBeTruthy();
  });

  it("returns focus to the trigger after Escape", async () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: /Search people/ });
    trigger.focus();
    await act(async () => fireEvent.click(trigger));
    const input = await screen.findByRole("combobox");
    expect(document.activeElement).toBe(input);
    await act(async () => fireEvent.keyDown(input, { key: "Escape" }));
    expect(screen.queryByRole("combobox")).toBeNull();
    // Radix moves focus on close in a zero-delay timeout.
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("returns focus to the element that had it when opened with Ctrl+K", async () => {
    render(<Harness />);
    const other = screen.getByRole("button", { name: "Elsewhere" });
    other.focus();
    await act(async () => fireEvent.keyDown(window, { key: "k", ctrlKey: true }));
    const input = await screen.findByRole("combobox");
    await act(async () => fireEvent.keyDown(input, { key: "Escape" }));
    await waitFor(() => expect(document.activeElement).toBe(other));
  });
});
