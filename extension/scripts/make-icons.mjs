/**
 * Renders the extension's PNG icons from the portal's mark (src/app/icon.svg geometry) with
 * Playwright's Chromium. Run after changing the mark: `pnpm --filter @team-portal/extension icons`.
 *
 *  - icon/{16,32,48,128}.png: the product mark (Chrome's extensions page, the Web Store, notifications).
 *  - icon/state-{in,out,break,off}-{16,32}.png: the toolbar button. The node shows the clock
 *    state (the fourth tile: orange = working, grey = clocked out, amber = on a break); "off" (not connected) is a
 *    grey tile with a slash.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "icon");
mkdirSync(out, { recursive: true });

// The default tile mark (public/brand/logo-mark-*.svg): three tiles plus the node tile.
const T = 42.32;
const A = 22;
const B = 71.68;
const tiles = (ink) => `
  <rect x="${A}" y="${A}" width="${T}" height="${T}" fill="${ink}"/>
  <rect x="${B}" y="${A}" width="${T}" height="${T}" fill="${ink}"/>
  <rect x="${A}" y="${B}" width="${T}" height="${T}" fill="${ink}"/>`;

const mark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 136 136">
  <rect width="136" height="136" rx="28" fill="#0C0D0F"/>${tiles("#F2EEE6")}
  <rect x="${B}" y="${B}" width="${T}" height="${T}" fill="#FF5A1F"/></svg>`;

/** Toolbar states: the node tile shows the clock state. */
const state = (node) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 136 136">
  <rect width="136" height="136" rx="28" fill="#0C0D0F"/>${tiles("#F2EEE6")}
  <rect x="${B}" y="${B}" width="${T}" height="${T}" fill="${node}"/></svg>`;

const off = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 136 136">
  <rect width="136" height="136" rx="28" fill="#5D6675"/>${tiles("#D7DBE1")}
  <rect x="${B}" y="${B}" width="${T}" height="${T}" fill="#D7DBE1"/>
  <line x1="22" y1="114" x2="114" y2="22" stroke="#5D6675" stroke-width="26" stroke-linecap="round"/>
  <line x1="22" y1="114" x2="114" y2="22" stroke="#FFFFFF" stroke-width="12" stroke-linecap="round"/></svg>`;

const jobs = [
  ...[16, 32, 48, 128].map((size) => ({ file: `${size}.png`, svg: mark, size })),
  ...[16, 32].flatMap((size) => [
    { file: `state-in-${size}.png`, svg: state("#FF5A1F"), size },
    { file: `state-out-${size}.png`, svg: state("#8A929E"), size },
    { file: `state-break-${size}.png`, svg: state("#FDB022"), size },
    { file: `state-off-${size}.png`, svg: off, size },
  ]),
];

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const job of jobs) {
    await page.setViewportSize({ width: job.size, height: job.size });
    const svg = job.svg.replace("<svg ", `<svg width="${job.size}" height="${job.size}" `);
    await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${svg}</body></html>`);
    await page.screenshot({ path: path.join(out, job.file), omitBackground: true, clip: { x: 0, y: 0, width: job.size, height: job.size } });
    console.log(`icon/${job.file}`);
  }
} finally {
  await browser.close();
}
