import "server-only";
/**
 * Demo validator (DEMO-02), ported from the kit's validate-demo.mjs with identical rules:
 *
 *  1. Static lint on the file minus the fonts block: network APIs, dynamic code loading,
 *     storage, string evaluation, frame escape, forbidden elements, external URLs, CSS
 *     imports, meta refresh, size cap, CSP meta present, pricing canaries absent, engine
 *     block byte-identical to the skeleton.
 *  2. JSON Schema (Ajv, draft 2020-12, exactly as the kit validator) + referential checks.
 *  3. Headless Chrome: the demo is served as a synthetic cross-origin document with the
 *     production CSP inside `<iframe sandbox="allow-scripts">`; ANY other request fails the
 *     run, as do console errors/warnings (CSP violations), page errors and empty screens. It
 *     walks every tier × role × module, runs axe (serious and critical violations fail; a scan that
 *     could not run also fails), and captures a thumbnail.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import type { ErrorObject, ValidateFunction } from "ajv";
import puppeteer from "puppeteer-core";
import { env } from "@/platform/env";
import { loadDemoKit, scriptBlock } from "./kit";
import { refChecks } from "./refs";
import type { DemoConfig } from "./config";
import type { DemoValidationReport } from "./report";
import { findNeedles } from "@/modules/exports/canary";

export const MAX_DEMO_BYTES = 1_500_000;

/**
 * The static-lint entry for a pricing-canary hit (PROP-04). It carries no value and no count: the report is
 * stored, shown to anyone who can see the demo, and sent back to the model on a retry.
 */
export const DEMO_PRICING_PROBLEM = "pricing canary present: a money amount that must not appear in a demo; use only the client's own domain figures";

export const DEMO_CSP_BASE =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'";

const BANS: [RegExp, string][] = [
  [/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|RTCPeerConnection/, "network API"],
  [/\bimport\s*\(|importScripts|new\s+(Shared)?Worker|serviceWorker/, "dynamic code loading"],
  [/document\.cookie|localStorage|sessionStorage|indexedDB/, "storage access (blocked in the sandbox anyway)"],
  [/\beval\s*\(|new\s+Function\s*\(|setTimeout\s*\(\s*["'`]/, "string evaluation"],
  [/window\.open\s*\(|\b(top|parent)\.(location|postMessage)|window\.top\b/, "frame escape"],
  [/<form\b|<iframe\b|<object\b|<embed\b|<base\b|<link\b|<frame\b|<portal\b/i, "forbidden element"],
  [/<meta[^>]+http-equiv=["']?refresh/i, "meta refresh"],
  [/<script[^>]+\bsrc\s*=/i, "external script"],
  [/\b(src|href|action|formaction|poster|srcset|data)\s*=\s*["']?\s*(https?:|\/\/|ftp:)/i, "external URL attribute"],
  [/url\(\s*["']?\s*(https?:|\/\/)/i, "external CSS url()"],
  [/@import/i, "CSS @import"],
  [/https?:\/\/(?!www\.w3\.org\/(2000\/svg|1999\/xlink)\b)/, "absolute URL"],
];

/** Stages 1 + 2 (no browser). */
export async function staticChecks(html: string, opts: { canaries?: string[]; maxBytes?: number } = {}): Promise<Pick<DemoValidationReport, "static" | "schema" | "refs" | "warnings" | "bytes" | "sha256"> & { config: DemoConfig | null }> {
  const kit = await loadDemoKit();
  const out = {
    bytes: Buffer.byteLength(html),
    sha256: createHash("sha256").update(html).digest("hex"),
    static: [] as string[],
    schema: [] as string[],
    refs: [] as string[],
    warnings: [] as string[],
    config: null as DemoConfig | null,
  };
  const noFonts = html.replace(/<style id="kw-fonts">[\s\S]*?<\/style>/, '<style id="kw-fonts"></style>');
  for (const [re, why] of BANS) {
    const m = noFonts.match(re);
    if (m) out.static.push(`${why}: "${m[0].slice(0, 60)}"`);
  }
  const max = opts.maxBytes ?? MAX_DEMO_BYTES;
  if (out.bytes > max) out.static.push(`file is ${out.bytes} bytes, cap ${max}`);
  if (!html.includes(`<meta http-equiv="Content-Security-Policy" content="default-src 'none';`)) out.static.push("missing CSP meta from the skeleton");
  // Whole-number matching (see findNeedles); pure-integer attribute values are layout numbers.
  // Never name the value: the report is shown to people without pricing.view and is fed back to the model.
  const canaryHits = findNeedles(html.replace(/="-?\d+"/g, '=""'), (opts.canaries ?? []).filter(Boolean)).length;
  if (canaryHits) out.static.push(DEMO_PRICING_PROBLEM);
  const engine = scriptBlock(html, "kw-engine");
  if (!engine) out.static.push("missing #kw-engine");
  else if (engine !== kit.engineBlock) out.static.push("#kw-engine differs from the skeleton (engine must never be edited per demo)");
  const views = scriptBlock(html, "kw-views") ?? "";
  const viewIds = [...views.matchAll(/KW\.view\(\s*['"]([\w-]+)['"]/g)].map((m) => m[1]);

  let cfg: DemoConfig | null = null;
  try {
    cfg = JSON.parse(scriptBlock(html, "kw-config") ?? "") as DemoConfig;
  } catch (e) {
    out.schema.push(`config JSON does not parse: ${(e as Error).message}`);
  }
  if (cfg) {
    out.schema.push(...validateConfigSchema(kit.schema, cfg));
    out.refs.push(...refChecks(cfg, viewIds, out.warnings));
    out.config = cfg;
  }
  return out;
}

/** Compiled once per schema object (the kit schema is loaded once per process). */
const compiled = new WeakMap<object, ValidateFunction>();

function formatAjvError(e: ErrorObject): string {
  const at = e.instancePath || "/";
  if (e.keyword === "additionalProperties") return `${at} has an unknown property "${String((e.params as { additionalProperty?: unknown }).additionalProperty)}"`;
  if (e.keyword === "enum") return `${at} ${e.message ?? "is not allowed"}: ${JSON.stringify((e.params as { allowedValues?: unknown }).allowedValues)}`;
  return `${at} ${e.message ?? "is invalid"}`;
}

/** Ajv 2020 against demo-config.schema.json (DEMO-STYLE-KIT §6 stage 2). Returns at most 30 readable errors. */
export function validateConfigSchema(schema: Record<string, unknown>, cfg: unknown): string[] {
  let validate = compiled.get(schema);
  if (!validate) {
    const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false, logger: false });
    validate = ajv.compile(schema);
    compiled.set(schema, validate);
  }
  if (validate(cfg)) return [];
  return (validate.errors ?? []).slice(0, 30).map(formatAjvError);
}

let axeSource: Promise<string> | null = null;
/** axe-core is a direct dependency: resolve it from the project root (the worker and scripts run there). */
function loadAxe(): Promise<string> {
  axeSource ??= (async () => {
    const direct = path.join(process.cwd(), "node_modules", "axe-core", "axe.min.js");
    if (existsSync(direct)) return readFile(direct, "utf8");
    const resolved = createRequire(path.join(process.cwd(), "package.json")).resolve("axe-core/axe.min.js");
    return readFile(resolved, "utf8");
  })().catch((err: unknown) => {
    axeSource = null;
    throw err;
  });
  return axeSource;
}

const DEMO_URL = "https://demos.kw.test/demo.html";
const PORTAL_URL = "https://portal.kw.test/";

/** Full validation: static + schema + refs, then the sandboxed headless run. */
export async function validateDemo(html: string, opts: { canaries?: string[]; thumbnail?: boolean } = {}): Promise<DemoValidationReport> {
  const started = Date.now();
  const s = await staticChecks(html, { canaries: opts.canaries });
  const report: DemoValidationReport = {
    ok: false,
    bytes: s.bytes,
    sha256: s.sha256,
    static: s.static,
    schema: s.schema,
    refs: s.refs,
    warnings: s.warnings,
    network: [],
    console: [],
    screens: 0,
    axe: [],
    axeRan: false,
    durationMs: 0,
    thumbnail: null,
  };
  const cfg = s.config;
  if (!report.static.length && !report.schema.length && !report.refs.length && cfg) {
    const csp = `${DEMO_CSP_BASE}; frame-ancestors https://portal.kw.test`;
    const browser = await puppeteer.launch({
      executablePath: env().CHROME_PATH,
      headless: true,
      args: ["--no-first-run", "--no-default-browser-check", "--disable-dev-shm-usage", ...(typeof process.getuid === "function" && process.getuid() === 0 ? ["--no-sandbox"] : [])],
    });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(30_000);
      await page.setViewport({ width: 1440, height: 900 });
      await page.setRequestInterception(true);
      page.on("request", (r) => {
        const u = r.url();
        if (u === DEMO_URL) return void r.respond({ status: 200, contentType: "text/html; charset=utf-8", headers: { "Content-Security-Policy": csp }, body: html });
        if (u === PORTAL_URL)
          return void r.respond({
            status: 200,
            contentType: "text/html",
            body: `<!doctype html><title>viewer</title><style>body{margin:0}</style><iframe sandbox="allow-scripts" referrerpolicy="no-referrer" src="${DEMO_URL}" style="width:1440px;height:900px;border:0"></iframe>`,
          });
        if (u === `${PORTAL_URL}favicon.ico`) return void r.respond({ status: 204, body: "" });
        if (u.startsWith("data:") || u.startsWith("about:")) return void r.continue();
        report.network.push(u);
        void r.abort();
      });
      page.on("console", (m) => {
        if (m.type() === "error" || m.type() === "warn") report.console.push(`${m.type()}: ${m.text()}`.slice(0, 400));
      });
      page.on("pageerror", (e) => report.console.push(`pageerror: ${(e as Error).message}`.slice(0, 400)));
      await page.goto(PORTAL_URL, { waitUntil: "load" });
      let frame = null;
      for (let i = 0; i < 60 && !frame; i++) {
        const f = page.frames().find((x) => x.url().startsWith("https://demos.kw.test"));
        if (f && (await f.$("#stage h1").catch(() => null))) frame = f;
        else await new Promise((r) => setTimeout(r, 100));
      }
      if (!frame) report.console.push("demo never rendered a page heading");
      else {
        const tiers = (cfg.tiers ?? []).map((t) => t.id);
        const roles = (cfg.roles ?? []).map((r) => r.id);
        for (const tier of tiers.length ? tiers : [""]) {
          for (const role of roles) {
            await frame.evaluate(
              (t: string, r: string) => {
                const KW = (window as unknown as { KW: { state: { tier: string; role: string } } }).KW;
                if (t) KW.state.tier = t;
                KW.state.role = r;
              },
              tier,
              role,
            );
            for (const m of cfg.modules) {
              await frame.evaluate((id: string) => {
                const KW = (window as unknown as { KW: { render: () => void } }).KW;
                if (location.hash === "#/" + id) KW.render();
                else location.hash = "#/" + id;
              }, m.id);
              await new Promise((r) => setTimeout(r, 40));
              const h1 = await frame.$eval("#stage h1", (e) => (e.textContent ?? "").trim()).catch(() => "");
              if (!h1) report.console.push(`empty screen: tier ${tier}, role ${role}, module ${m.id}`);
              report.screens++;
            }
          }
        }
        await frame.evaluate((c: DemoConfig) => {
          const KW = (window as unknown as { KW: { state: { tier: string; role: string }; render: () => void } }).KW;
          const S = KW.state;
          S.tier = c.defaultTier || c.tiers[0].id;
          S.role = c.defaultRole || c.roles[0].id;
          const home = "#/" + (c.roles.find((r) => r.id === S.role)?.home || c.modules[0].id);
          if (location.hash === home) KW.render();
          else location.hash = home;
        }, cfg);
        await new Promise((r) => setTimeout(r, 400));
        // The accessibility scan is required (DEMO-STYLE-KIT §6): if axe cannot load or run, the demo fails.
        try {
          const axe = await loadAxe();
          await frame.addScriptTag({ content: axe });
          report.axe = await frame.evaluate(async () => {
            const a = (window as unknown as { axe: { run: (d: Document, o: unknown) => Promise<{ violations: { id: string; impact: string; nodes: { target: string[] }[] }[] }> } }).axe;
            const res = await a.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] });
            return res.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id} (${v.impact}) x${v.nodes.length}: ${v.nodes[0]?.target.join(" ")}`);
          });
          report.axeRan = true;
        } catch (err) {
          report.axe.push(`accessibility scan could not run: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300));
        }
        if (opts.thumbnail !== false) {
          const shot = await page.screenshot({ type: "jpeg", quality: 62, clip: { x: 0, y: 0, width: 1440, height: 900 } });
          report.thumbnail = `data:image/jpeg;base64,${Buffer.from(shot).toString("base64")}`;
        }
      }
    } finally {
      await browser.close().catch(() => undefined);
    }
  }
  report.durationMs = Date.now() - started;
  report.ok = !report.static.length && !report.schema.length && !report.refs.length && !report.network.length && !report.console.length && !report.axe.length && report.axeRan && report.screens > 0;
  return report;
}
