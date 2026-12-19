/**
 * Production starts empty, so every empty state is somebody's first impression (DIRECTION-V3 §9,
 * §10: "What will appear, why, one action"). Every `<EmptyState>` in the app must carry a headline
 * and a teaching sentence, and none may say only "No data". The finance reports page, the leave
 * balances and the invoices header have dedicated first-run copy (launch).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../..");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name.endsWith(".tsx") && !/\.test\.tsx$/.test(name)) out.push(full);
  }
  return out;
}

/** The opening tag of each <EmptyState …/> (props up to the first self-closing `/>` at depth 0). */
function emptyStates(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/<EmptyState\b/g)) {
    let depth = 0;
    let i = m.index!;
    for (; i < text.length; i++) {
      const ch = text[i];
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (depth === 0 && ch === "/" && text[i + 1] === ">") break;
      else if (depth === 0 && ch === ">" && text[i - 1] !== "=") break;
    }
    out.push(text.slice(m.index!, i));
  }
  return out;
}

const files = walk(SRC);
const usages = files.flatMap((f) => emptyStates(readFileSync(f, "utf8")).map((tag) => ({ file: path.relative(SRC, f), tag })));

describe("empty states teach", () => {
  it("there are empty states to check", () => {
    expect(usages.length).toBeGreaterThan(100);
  });

  it.each(usages.map((u, i) => [`${u.file} #${i}`, u.tag] as const))("%s has a headline and a sentence", (_name, tag) => {
    expect(tag).toMatch(/\btitle=/);
    expect(tag).toMatch(/\bdescription=/);
    expect(tag).not.toMatch(/title="(No data|Empty|Nothing here|No results)\.?"/i);
  });

  it("finance reports show a designed first-run state instead of zero charts", () => {
    const page = readFileSync(path.join(SRC, "app/(app)/finance/reports/page.tsx"), "utf8");
    expect(page).toContain("noData ? (");
    expect(page).toContain('title="Nothing to report yet."');
    expect(page).toMatch(/best && best\.netUsd !== 0/);
  });

  it("people who can set up leave get the first action when there are no leave types", () => {
    const page = readFileSync(path.join(SRC, "app/(app)/leave/page.tsx"), "utf8");
    expect(page).toMatch(/can\(actor, "leave\.manage"\) \? \(\s*<EmptyState/);
    expect(page).toContain('href="/settings/leave"');
  });
});
