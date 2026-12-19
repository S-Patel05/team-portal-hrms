/**
 * Real HTTP status codes for refused and missing pages.
 *
 * A `loading.tsx` wraps its segment's page AND every nested layout/page in a Suspense
 * boundary. Next.js sends the response headers as soon as everything outside Suspense has
 * rendered, so a `notFound()`, `forbidden()` or `redirect()` raised below a loading boundary
 * arrives after a 200 has already been sent: the browser gets the 404 screen with status 200.
 * The rule for `src/app/(app)`: no route-level loading boundary above a page or layout that
 * makes an access or existence decision. Navigation feedback comes from the shell
 * (`NavigationProgress`); a page that wants progressive loading wraps its slow parts in its
 * own <Suspense> AFTER its checks. Live check: tests/http/route-status.http.test.ts.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const APP = path.join(ROOT, "src/app/(app)");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const files = walk(APP);
const rel = (f: string) => path.relative(APP, f).split(path.sep).join("/");
const read = (f: string) => readFileSync(f, "utf8");

/** Calls that decide the response status (directly, or via a helper that does). */
const DECISION = /\b(notFound|forbidden|unauthorized|redirect|permanentRedirect|requirePagePermission|requirePageActor|projectOr404|loadProposal|loadDocContext)\s*\(/;

/** Segments allowed to keep a loading.tsx, because nothing at or below them decides the status. */
const LOADING_ALLOWED = new Set(["dashboard/loading.tsx"]);

describe("access and existence are decided before the response streams", () => {
  it("there is no loading.tsx above guarded routes in (app)", () => {
    const loading = files.filter((f) => path.basename(f) === "loading.tsx").map(rel);
    expect(loading.filter((f) => !LOADING_ALLOWED.has(f))).toEqual([]);
  });

  it("allowed loading boundaries wrap no page or layout that decides the status", () => {
    for (const allowed of LOADING_ALLOWED) {
      const dir = path.dirname(allowed);
      const below = files.filter((f) => rel(f).startsWith(`${dir}/`) && /\/(page|layout)\.tsx$/.test(f));
      for (const f of below) {
        // The dashboard reads the actor through the (app) layout's cached session lookup;
        // `requirePageActor` there can only redirect a signed-out request the proxy already redirected.
        const src = read(f).replace(/requirePageActor\s*\(/g, "");
        expect(DECISION.test(src), `${rel(f)} decides the status below ${allowed}`).toBe(false);
      }
    }
  });

  it("refusals answer 403 in place instead of redirecting to a 200 page", () => {
    const authz = read(path.join(ROOT, "src/platform/authz/index.ts"));
    expect(authz).toMatch(/if \(!can\(actor, permission\)\) forbidden\(\);/);
    const offenders = walk(path.join(ROOT, "src/app")).filter((f) => /\.tsx?$/.test(f) && /redirect\(\s*["'`]\/forbidden/.test(read(f)));
    expect(offenders.map((f) => path.relative(ROOT, f))).toEqual([]);
    expect(read(path.join(ROOT, "next.config.ts"))).toMatch(/authInterrupts:\s*true/);
    expect(statSync(path.join(APP, "forbidden.tsx")).isFile()).toBe(true);
    expect(statSync(path.join(ROOT, "src/app/forbidden.tsx")).isFile()).toBe(true);
  });

  it("the shell gives navigation feedback in place of route-level skeletons", () => {
    expect(read(path.join(ROOT, "src/components/shell/top-bar.tsx"))).toMatch(/<NavigationProgress \/>/);
  });
});
