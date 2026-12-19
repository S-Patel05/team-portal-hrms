/**
 * Every tour step must point at something real: its `data-tour` anchor exists in the code (a
 * `data-tour="…"` attribute or a Section `tour="…"` prop), its page is a real route, and page tours
 * match a real dynamic route. Renaming or deleting an anchored element without updating the tour
 * fails here instead of silently turning a coach mark into a centred card.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { NAV_ITEMS } from "@/config/nav";
import { TOURS } from "./tours";

const SRC = path.resolve(__dirname, "../..");
const APP = path.join(SRC, "app", "(app)");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(tsx|ts)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

const FILES = walk(SRC);
const DECLARED = new Map<string, string[]>();
for (const f of FILES) {
  const text = readFileSync(f, "utf8");
  for (const m of text.matchAll(/(?:data-tour|\btour)="([a-z0-9.:/_-]+)"/gi)) {
    const list = DECLARED.get(m[1]!) ?? [];
    list.push(path.relative(SRC, f));
    DECLARED.set(m[1]!, list);
  }
}
// The sidebar tags every visible nav item with `data-tour={`nav:${item.href}`}`.
const sidebar = readFileSync(path.join(SRC, "components/shell/app-sidebar.tsx"), "utf8");
if (sidebar.includes("data-tour={`nav:${item.href}`}")) {
  for (const i of NAV_ITEMS) if (!i.hidden) DECLARED.set(`nav:${i.href}`, ["components/shell/app-sidebar.tsx"]);
}

function routeDir(p: string): string {
  return path.join(APP, ...p.split("/").filter(Boolean));
}

/** The page file and its layouts up to (app), for a static path. */
function routeSources(p: string): string {
  const segs = p.split("/").filter(Boolean);
  let text = "";
  for (let i = segs.length; i >= 0; i--) {
    const dir = path.join(APP, ...segs.slice(0, i));
    for (const f of i === segs.length ? ["page.tsx", "layout.tsx"] : ["layout.tsx"]) {
      const file = path.join(dir, f);
      if (existsSync(file)) text += readFileSync(file, "utf8");
    }
  }
  return text;
}

/** `/projects/*` → a directory path where each `*` is a dynamic `[segment]`. */
function patternExists(pattern: string): boolean {
  let dirs = [APP];
  for (const seg of pattern.split("/").filter(Boolean)) {
    const next: string[] = [];
    for (const d of dirs) {
      if (!existsSync(d)) continue;
      if (seg === "*") for (const n of readdirSync(d)) if (/^\[[^.]+\]$/.test(n)) next.push(path.join(d, n));
      if (seg !== "*" && existsSync(path.join(d, seg))) next.push(path.join(d, seg));
    }
    dirs = next;
  }
  return dirs.some((d) => existsSync(path.join(d, "page.tsx")));
}

const steps = TOURS.flatMap((t) => t.steps.map((s) => ({ tour: t, step: s, label: `${t.id}/${s.id}` })));

describe("tour anchors exist in the code", () => {
  it.each(steps.filter((x) => x.step.anchor).map((x) => [x.label, x.step.anchor!] as const))("%s → %s", (_label, anchor) => {
    expect(DECLARED.has(anchor), `data-tour="${anchor}" is not declared anywhere under src/`).toBe(true);
  });

  it.each(steps.filter((x) => x.step.phoneAnchor).map((x) => [x.label, x.step.phoneAnchor!] as const))("%s (phone) → %s", (_label, anchor) => {
    expect(DECLARED.has(anchor), `data-tour="${anchor}" is not declared anywhere under src/`).toBe(true);
  });

  it("the shared page anchors come from the page header", () => {
    expect(DECLARED.get("page.header")).toContain("components/shell/page-header.tsx");
    expect(DECLARED.get("page.actions")).toContain("components/shell/page-header.tsx");
  });
});

describe("tour pages are real routes", () => {
  it.each(steps.filter((x) => x.step.path).map((x) => [x.label, x.step.path!] as const))("%s opens %s", (_label, p) => {
    expect(existsSync(path.join(routeDir(p), "page.tsx")), `no page for ${p}`).toBe(true);
  });

  it.each(steps.filter((x) => x.step.path && x.step.anchor?.startsWith("page.")).map((x) => [x.label, x.step.path!, x.step.anchor!] as const))(
    "%s: %s renders the page header it points at (%s)",
    (_label, p, anchor) => {
      const text = routeSources(p);
      const usesHeader = /PageHeader|<[A-Z][A-Za-z]*View\b|<[A-Z][A-Za-z]*Page\b/.test(text);
      expect(usesHeader, `${p} has no PageHeader`).toBe(true);
      if (anchor === "page.actions" && text.includes("<PageHeader")) expect(/\b(tools|actions)=\{/.test(text), `${p}'s PageHeader has no actions`).toBe(true);
    },
  );

  it.each(TOURS.filter((t) => t.kind === "page").map((t) => [t.id, t.page!] as const))("page tour %s matches a real route %s", (_id, pattern) => {
    expect(patternExists(pattern)).toBe(true);
  });
});
