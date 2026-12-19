import "server-only";
import { createHash } from "node:crypto";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { env } from "@/platform/env";
import { logger } from "@/platform/logger";

/**
 * Render service v1 (platform-grade, ARCHITECTURE §6.1): self-contained HTML → PDF via
 * puppeteer-core driving a locally installed Chrome/Chromium (`CHROME_PATH`).
 *
 * - One long-lived browser per process, a fresh BrowserContext (own renderer process, no shared
 *   cookies/storage) and page per job, bounded concurrency (PDF-PIPELINE §4).
 * - Network is blocked in the render page: only `data:` and `about:` URLs load, so a
 *   template can never fetch remote content (SSRF / tracking pixels) and output is
 *   deterministic (fonts embedded by the caller, see assets.ts).
 * - Tagged (accessible) PDF + document outline; CSS `@page` sizing with an explicit `format`
 *   fallback (callers pass the size per document type, see page-size.ts; never a silent default).
 * - Long documents (spec/proposal exports) go through `renderDocumentPdf()` in document-pdf.ts,
 *   which drives a page from `withRenderPage()`.
 * - Hard per-job timeout; a crashed/disconnected browser is relaunched on next use.
 *
 * Intended for the worker and scripts (KW_PROCESS=worker|script). Callers persist the
 * returned bytes with the storage port and never re-render on download.
 */

export interface RenderPdfOptions {
  /** Document title written to PDF metadata (also used for the outline). */
  title?: string;
  format?: "A4" | "Letter";
  landscape?: boolean;
  /** Per-job timeout (ms). */
  timeoutMs?: number;
  /** Header/footer templates (Chromium `displayHeaderFooter`); omit for none. */
  headerTemplate?: string;
  footerTemplate?: string;
}

export interface RenderedPdf {
  bytes: Buffer;
  sha256: string;
  pages: number;
  /** Chrome product string used, recorded for reproducibility. */
  engine: string;
}

export class RenderError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "RenderError";
  }
}

const MAX_CONCURRENCY = 2;
let active = 0;
const waiters: (() => void)[] = [];

async function acquire() {
  if (active < MAX_CONCURRENCY) {
    active++;
    return;
  }
  await new Promise<void>((resolve) => waiters.push(resolve));
  active++;
}

function release() {
  active--;
  waiters.shift()?.();
}

type G = typeof globalThis & { __kwRenderBrowser?: Promise<Browser> | null };
const g = globalThis as G;

function launchArgs(): string[] {
  const args = [
    "--disable-dev-shm-usage",
    "--font-render-hinting=none",
    "--disable-gpu",
    "--no-first-run",
    "--disable-extensions",
    // Concurrent pages are "background" tabs: without these a second Paged.js layout is throttled (PDF-PIPELINE §4).
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
  ];
  // Containers often run Chromium as root, which requires disabling the setuid sandbox.
  if (typeof process.getuid === "function" && process.getuid() === 0) args.push("--no-sandbox");
  return args;
}

async function browser(): Promise<Browser> {
  if (!g.__kwRenderBrowser) {
    const executablePath = env().CHROME_PATH;
    g.__kwRenderBrowser = puppeteer
      .launch({ executablePath, headless: true, args: launchArgs() })
      .then((b) => {
        b.on("disconnected", () => {
          logger.warn("render browser disconnected; will relaunch on next job");
          g.__kwRenderBrowser = null;
        });
        return b;
      })
      .catch((err) => {
        g.__kwRenderBrowser = null;
        throw new RenderError(`Could not start Chrome at "${executablePath}". Set CHROME_PATH to a Chrome/Chromium binary.`, { cause: err });
      });
  }
  return g.__kwRenderBrowser;
}

function countPages(pdf: Buffer): number {
  const m = pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g);
  return m ? m.length : 0;
}

/**
 * A sandboxed render page under the shared semaphore, for callers that must drive the page themselves
 * (Paged.js documents, see document-pdf.ts). Guarantees: bounded concurrency, one BrowserContext per job
 * (its own renderer process, so layouts run in parallel, and no shared state between jobs), network
 * blocked except `data:`/`about:`, print media emulated, a hard per-job timeout, context always closed.
 */
export async function withRenderPage<T>(fn: (page: Page, ctx: { engine: string }) => Promise<T>, timeoutMs = 120_000): Promise<T> {
  await acquire();
  try {
    const b = await browser();
    const context = await b.createBrowserContext();
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(timeoutMs);
      await page.setRequestInterception(true);
      page.on("request", (req) => {
        const url = req.url();
        if (url.startsWith("data:") || url.startsWith("about:")) void req.continue();
        else void req.abort("blockedbyclient");
      });
      await page.emulateMediaType("print");
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new RenderError(`render timed out after ${timeoutMs} ms`)), timeoutMs);
      });
      try {
        return await Promise.race([fn(page, { engine: await b.version() }), timeout]);
      } finally {
        clearTimeout(timer);
      }
    } finally {
      await context.close().catch(() => undefined);
    }
  } finally {
    release();
  }
}

/** Render a complete, self-contained, single-flow HTML document (payslips) to PDF bytes. */
export async function renderPdf(htmlDocument: string, opts: RenderPdfOptions = {}): Promise<RenderedPdf> {
  const timeout = opts.timeoutMs ?? 60_000;
  try {
    return await withRenderPage(async (page, ctx) => {
      await page.setContent(htmlDocument, { waitUntil: "load", timeout });
      await page.evaluate("document.fonts.ready.then(() => true)");
      const bytes = Buffer.from(
        await page.pdf({
          format: opts.format ?? "A4",
          landscape: opts.landscape ?? false,
          printBackground: true,
          preferCSSPageSize: true,
          tagged: true,
          outline: true,
          waitForFonts: true,
          displayHeaderFooter: Boolean(opts.headerTemplate || opts.footerTemplate),
          headerTemplate: opts.headerTemplate ?? "<span></span>",
          footerTemplate: opts.footerTemplate ?? "<span></span>",
          timeout,
        }),
      );
      if (bytes.length < 100 || bytes.subarray(0, 4).toString("ascii") !== "%PDF") throw new RenderError("Chrome returned an invalid PDF");
      return {
        bytes,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        pages: countPages(bytes),
        engine: ctx.engine,
      };
    }, timeout);
  } catch (err) {
    if (err instanceof RenderError) throw err;
    throw new RenderError(`PDF rendering failed: ${(err as Error)?.message ?? String(err)}`, { cause: err });
  }
}

/** Close the shared browser (worker shutdown, scripts, tests). */
export async function closeRenderer(): Promise<void> {
  const pending = g.__kwRenderBrowser;
  g.__kwRenderBrowser = null;
  if (pending) {
    const b = await pending.catch(() => null);
    b?.removeAllListeners("disconnected");
    await b?.close().catch(() => undefined);
  }
}
