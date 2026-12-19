// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { isInternalNavigation } from "@/components/shell/navigation-progress";

const current = new URL("http://localhost:3000/tasks?status=open");
const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

function anchor(href: string, attrs: Record<string, string> = {}): HTMLAnchorElement {
  const a = document.createElement("a");
  a.setAttribute("href", href);
  for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v);
  return a;
}

describe("shell navigation progress: which clicks start it", () => {
  it("starts for in-app links to another page or query", () => {
    expect(isInternalNavigation(click, anchor("/dashboard"), current)).toBe(true);
    expect(isInternalNavigation(click, anchor("/tasks?status=done"), current)).toBe(true);
    expect(isInternalNavigation(click, anchor("http://localhost:3000/leave"), current)).toBe(true);
  });

  it("ignores the current page, hash jumps, new tabs, downloads, API routes and other origins", () => {
    expect(isInternalNavigation(click, anchor("/tasks?status=open"), current)).toBe(false);
    expect(isInternalNavigation(click, anchor("#comments"), current)).toBe(false);
    expect(isInternalNavigation(click, anchor("/tasks?status=open#x"), current)).toBe(false);
    expect(isInternalNavigation(click, anchor("/dashboard", { target: "_blank" }), current)).toBe(false);
    expect(isInternalNavigation(click, anchor("/report.csv", { download: "" }), current)).toBe(false);
    expect(isInternalNavigation(click, anchor("/api/finance/export?x=1"), current)).toBe(false);
    expect(isInternalNavigation(click, anchor("https://example.com/"), current)).toBe(false);
    expect(isInternalNavigation(click, anchor("mailto:hr@example.com"), current)).toBe(false);
  });

  it("ignores modified and non-primary clicks", () => {
    expect(isInternalNavigation({ ...click, metaKey: true }, anchor("/dashboard"), current)).toBe(false);
    expect(isInternalNavigation({ ...click, ctrlKey: true }, anchor("/dashboard"), current)).toBe(false);
    expect(isInternalNavigation({ ...click, shiftKey: true }, anchor("/dashboard"), current)).toBe(false);
    expect(isInternalNavigation({ ...click, button: 1 }, anchor("/dashboard"), current)).toBe(false);
  });
});
