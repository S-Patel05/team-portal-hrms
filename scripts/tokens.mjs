// Portal v3 token source ("Warm and clear"). This file IS the colour source: the palette and the
// measured contrast floors are defined below; DESIGN.md at the repo root describes the system.
//
// One source for four modes: light, dark, light + High contrast, dark + High contrast.
// Colours are authored in OKLCH, gamut-mapped to sRGB (chroma reduced until in gamut) and
// written as hex. The hex is what renders and what is measured: WCAG 2.x ratio and APCA Lc
// (0.0.98G-4g constants, the same maths as warm-human/tools/tokens.mjs).
//
// Run:  pnpm tokens            writes src/app/tokens.css (imported by src/app/globals.css)
//       pnpm tokens --docs     also refreshes optional local design notes (skipped when absent)
//       pnpm tokens --check    measures only and fails when src/app/tokens.css is stale
// Exit code 1 when any floor fails (or, with --check, when the file is out of date), so CI can run it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "..");
const DESIGN = path.join(ROOT, ".planning/design");
const OUT = path.join(DESIGN, "v3/tools/out");
const APP_TOKENS = path.join(ROOT, "src/app/tokens.css");
const args = new Set(process.argv.slice(2));

/* ---------------------------------------------------------------- colour maths */
function oklchToLinear(L, C, h) {
  const hr = (h * Math.PI) / 180;
  const a = C * Math.cos(hr), b = C * Math.sin(hr);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}
const inGamut = (rgb) => rgb.every((v) => v >= -0.0005 && v <= 1.0005);
function toHex(v) {
  if (typeof v === "string") return v.toLowerCase();
  const [L, C, h] = v;
  let c = C, lin = oklchToLinear(L, c, h);
  while (!inGamut(lin) && c > 0) { c = Math.max(0, c - 0.002); lin = oklchToLinear(L, c, h); }
  const enc = (x) => { x = Math.min(1, Math.max(0, x)); return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055; };
  return "#" + lin.map((x) => Math.round(enc(x) * 255).toString(16).padStart(2, "0")).join("");
}
const hexRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function relLum(hex) {
  const f = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = hexRgb(hex).map(f);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const wcag = (a, b) => { const [x, y] = [relLum(a), relLum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
function apca(txt, bg) {
  const Y = (hex) => { const [r, g, b] = hexRgb(hex).map((c) => (c / 255) ** 2.4); return 0.2126729 * r + 0.7151522 * g + 0.072175 * b; };
  const clamp = (y) => (y > 0.022 ? y : y + (0.022 - y) ** 1.414);
  const t = clamp(Y(txt)), k = clamp(Y(bg));
  if (Math.abs(k - t) < 0.0005) return 0;
  if (k > t) { const s = (k ** 0.56 - t ** 0.57) * 1.14; return s < 0.1 ? 0 : (s - 0.027) * 100; }
  const s = (k ** 0.65 - t ** 0.62) * 1.14; return s > -0.1 ? 0 : (s + 0.027) * 100;
}

/* ---------------------------------------------------------------- source (OKLCH) */
// Area hues (wayfinding glyphs and tiles only) and avatar hues, as in warm-human.
const AREAS = { gold: 74, blue: 256, green: 152, pink: 357, sky: 228, indigo: 277, teal: 188, red: 27, lime: 130, slate: 255 };
const AVATAR_HUES = [20, 58, 95, 140, 180, 218, 255, 340];
const areaSat = (n) => (n === "slate" ? 0.035 : n === "teal" ? 0.105 : n === "sky" ? 0.125 : n === "green" ? 0.145 : n === "lime" || n === "gold" ? 0.155 : 0.18);

const light = {
  // surfaces (warm stone, not cream)
  canvas: [0.977, 0.0032, 70], sidebar: [0.958, 0.0068, 70], surface: [1, 0, 0], raised: [0.963, 0.0065, 78],
  sunken: [0.951, 0.0075, 76], overlay: [1, 0, 0], hero: [0.952, 0.048, 68], "bubble-mine": [0.952, 0.034, 62],
  "unread-bg": [0.975, 0.02, 66], skeleton: [0.935, 0.008, 74], "mention-bg": [0.967, 0.052, 90],
  sheet: [0.997, 0.002, 80],
  // lines
  line: [0.912, 0.008, 76], "line-strong": [0.855, 0.011, 74], "line-control": [0.6, 0.014, 68],
  // text
  ink: [0.24, 0.013, 52], "ink-2": [0.43, 0.015, 58], "ink-3": [0.515, 0.015, 62],
  // action: the only saturated colour on controls (signal orange tuned for AA)
  action: [0.553, 0.195, 38.4], "action-hover": [0.5, 0.18, 37], "action-press": [0.46, 0.165, 36], "on-action": [1, 0, 0],
  "action-ink": [0.52, 0.18, 38], "action-tint": [0.955, 0.032, 55], "action-tint-ink": [0.45, 0.155, 38], focus: [0.553, 0.195, 38.4],
  "danger-fill": [0.52, 0.19, 27], "on-danger": [1, 0, 0], "count-bg": [0.555, 0.205, 27], "count-ink": [1, 0, 0],
  // six status tones: bg (badge tint) / ink (text) / solid (dot, icon, meter)
  "ok-bg": [0.962, 0.036, 155], "ok-ink": [0.44, 0.115, 152], "ok-solid": [0.6, 0.16, 150],
  "wait-bg": [0.967, 0.052, 90], "wait-ink": [0.47, 0.1, 68], "wait-solid": [0.665, 0.15, 68],
  "bad-bg": [0.962, 0.024, 22], "bad-ink": [0.5, 0.185, 27], "bad-solid": [0.6, 0.21, 27],
  "info-bg": [0.962, 0.024, 250], "info-ink": [0.48, 0.165, 258], "info-solid": [0.58, 0.18, 256],
  "ai-bg": [0.962, 0.028, 300], "ai-ink": [0.48, 0.19, 300], "ai-solid": [0.57, 0.21, 300],
  "neutral-bg": [0.952, 0.007, 75], "neutral-ink": [0.42, 0.014, 60], "neutral-solid": [0.62, 0.012, 68],
  // data
  "chart-muted": [0.85, 0.01, 75], "chart-grid": [0.915, 0.008, 76], "chart-axis": [0.8, 0.012, 74],
  "illo-ink": [0.3, 0.02, 50], "illo-paper": [1, 0, 0],
};
const dark = {
  canvas: [0.17, 0.0065, 62], sidebar: [0.15, 0.006, 62], surface: [0.228, 0.008, 62], raised: [0.268, 0.009, 62],
  sunken: [0.143, 0.006, 62], overlay: [0.282, 0.01, 62], hero: [0.285, 0.045, 58], "bubble-mine": [0.295, 0.042, 55],
  "unread-bg": [0.252, 0.022, 58], skeleton: [0.3, 0.009, 62], "mention-bg": [0.285, 0.05, 82],
  sheet: [0.972, 0.004, 80], // documents stay on a light sheet in dark mode (SYNTHESIS P21)
  line: [0.36, 0.011, 62], "line-strong": [0.43, 0.012, 62], "line-control": [0.62, 0.012, 68],
  ink: [0.955, 0.006, 80], "ink-2": [0.875, 0.012, 74], "ink-3": [0.79, 0.013, 70],
  action: [0.77, 0.165, 54], "action-hover": [0.81, 0.145, 58],
  "action-press": [0.79, 0.155, 56], // v3 fix: was 0.72 (APCA Lc 53); pressed now lightens, like hover
  "on-action": [0.16, 0.03, 40],
  "action-ink": [0.8, 0.13, 55], "action-tint": [0.305, 0.06, 45], "action-tint-ink": [0.88, 0.085, 58], focus: [0.77, 0.15, 52],
  "danger-fill": [0.56, 0.19, 27], "on-danger": [1, 0, 0], // v3 fix: white on red (was near-black on salmon, Lc 46)
  "count-bg": [0.56, 0.2, 27], "count-ink": [1, 0, 0], // v3 fix: white on red in both themes (was Lc 52)
  "ok-bg": [0.3, 0.055, 155], "ok-ink": [0.87, 0.12, 155], "ok-solid": [0.74, 0.16, 152],
  "wait-bg": [0.31, 0.055, 82], "wait-ink": [0.89, 0.115, 90], "wait-solid": [0.83, 0.15, 85],
  "bad-bg": [0.31, 0.065, 25], "bad-ink": [0.86, 0.09, 22], "bad-solid": [0.71, 0.18, 25],
  "info-bg": [0.31, 0.065, 255], "info-ink": [0.86, 0.08, 252], "info-solid": [0.72, 0.14, 255],
  "ai-bg": [0.31, 0.075, 300], "ai-ink": [0.87, 0.09, 300], "ai-solid": [0.73, 0.16, 300],
  "neutral-bg": [0.3, 0.009, 62], "neutral-ink": [0.86, 0.011, 74], "neutral-solid": [0.66, 0.012, 68],
  "chart-muted": [0.43, 0.012, 64], "chart-grid": [0.32, 0.01, 62], "chart-axis": [0.42, 0.012, 64],
  "illo-ink": [0.92, 0.012, 70], "illo-paper": [0.3, 0.01, 62],
};
for (const [name, h] of Object.entries(AREAS)) {
  const sat = areaSat(name);
  light[`a-${name}`] = [name === "gold" ? 0.615 : name === "indigo" ? 0.52 : 0.575, sat, h];
  light[`a-${name}-tile`] = [0.945, name === "slate" ? 0.012 : name === "gold" || name === "lime" ? 0.07 : 0.05, h];
  dark[`a-${name}`] = [0.8, sat * 0.85, h];
  dark[`a-${name}-tile`] = [0.32, name === "slate" ? 0.014 : 0.065, h];
}
AVATAR_HUES.forEach((h, i) => {
  light[`av${i + 1}-bg`] = [0.89, 0.08, h]; light[`av${i + 1}-ink`] = [0.36, 0.11, h];
  dark[`av${i + 1}-bg`] = [0.43, 0.095, h]; dark[`av${i + 1}-ink`] = [0.96, 0.035, h];
});
// Charts: dataviz reference slots, validated with validate_palette.js against these surfaces (see DIRECTION-V3 §4.6).
Object.assign(light, { "chart-1": "#2a78d6", "chart-2": "#eb6834", "chart-3": "#1baf7a", "chart-4": "#6250d6", "chart-5": "#eda100", "chart-1-soft": "#9ec5f4" });
Object.assign(dark, { "chart-1": "#3987e5", "chart-2": "#d95926", "chart-3": "#199e70", "chart-4": "#9085e9", "chart-5": "#c98500", "chart-1-soft": "#1c5cab" });

/* High contrast (data-contrast="more"): overrides only, everything else inherits.
   Floors: primary 15:1, secondary 12:1, meta and every label 7:1, controls and icons 4.5:1,
   card borders 3:1. Generated from the same roles, pushed further (Linear/Primer approach). */
const hcLight = {
  ink: [0.18, 0.012, 52], "ink-2": [0.265, 0.014, 56], "ink-3": [0.36, 0.015, 60],
  line: [0.66, 0.012, 70], "line-strong": [0.56, 0.013, 68], "line-control": [0.42, 0.014, 64],
  action: [0.46, 0.165, 36], "action-hover": [0.41, 0.15, 35], "action-press": [0.37, 0.135, 34],
  "action-ink": [0.42, 0.155, 37], "action-tint-ink": [0.36, 0.13, 37], focus: [0.36, 0.13, 36],
  "danger-fill": [0.45, 0.17, 27], "count-bg": [0.45, 0.18, 27],
  "ok-ink": [0.37, 0.1, 152], "ok-solid": [0.5, 0.14, 150],
  "wait-ink": [0.38, 0.085, 68], "wait-solid": [0.55, 0.12, 68],
  "bad-ink": [0.42, 0.17, 27], "bad-solid": [0.5, 0.19, 27],
  "info-ink": [0.39, 0.15, 258], "info-solid": [0.48, 0.17, 256],
  "ai-ink": [0.39, 0.17, 300], "ai-solid": [0.47, 0.19, 300],
  "neutral-ink": [0.32, 0.012, 60], "neutral-solid": [0.48, 0.012, 68],
  "chart-axis": [0.6, 0.012, 74], "chart-2": "#d9531e", "chart-3": "#0f8f6a", "chart-5": "#a06a00", // validated: adjacent 5 + all-pairs 1–3 pass, all ≥ 3:1
};
const hcDark = {
  canvas: [0.115, 0.005, 62], sidebar: [0.1, 0.005, 62], surface: [0.2, 0.006, 62], raised: [0.24, 0.007, 62],
  sunken: [0.09, 0.005, 62], overlay: [0.26, 0.008, 62], hero: [0.255, 0.04, 58], "bubble-mine": [0.26, 0.035, 55],
  "unread-bg": [0.23, 0.02, 58], skeleton: [0.28, 0.008, 62], "mention-bg": [0.25, 0.045, 82],
  line: [0.58, 0.012, 62], "line-strong": [0.7, 0.012, 62], "line-control": [0.8, 0.012, 68],
  ink: [0.995, 0.002, 80], "ink-2": [0.95, 0.007, 78], "ink-3": [0.88, 0.011, 74],
  action: [0.83, 0.14, 58], "action-hover": [0.86, 0.12, 60], "action-press": [0.845, 0.13, 59], "on-action": [0.13, 0.03, 40],
  "action-ink": [0.88, 0.1, 58], "action-tint": [0.27, 0.06, 45], "action-tint-ink": [0.94, 0.06, 60], focus: [0.86, 0.12, 56],
  "danger-fill": [0.47, 0.18, 27], "count-bg": [0.86, 0.08, 22], "count-ink": [0.13, 0.03, 25],
  "ok-bg": [0.26, 0.05, 155], "ok-ink": [0.93, 0.1, 155], "ok-solid": [0.8, 0.15, 152],
  "wait-bg": [0.27, 0.05, 82], "wait-ink": [0.94, 0.1, 90], "wait-solid": [0.86, 0.14, 85],
  "bad-bg": [0.27, 0.06, 25], "bad-ink": [0.92, 0.07, 22], "bad-solid": [0.78, 0.15, 25],
  "info-bg": [0.27, 0.06, 255], "info-ink": [0.92, 0.06, 252], "info-solid": [0.8, 0.11, 255],
  "ai-bg": [0.27, 0.07, 300], "ai-ink": [0.93, 0.07, 300], "ai-solid": [0.8, 0.13, 300],
  "neutral-bg": [0.26, 0.008, 62], "neutral-ink": [0.93, 0.008, 74], "neutral-solid": [0.76, 0.01, 68],
  "chart-grid": [0.36, 0.01, 62], "chart-axis": [0.62, 0.012, 64],
};
for (const [name, h] of Object.entries(AREAS)) {
  const sat = areaSat(name);
  hcLight[`a-${name}`] = [0.45, sat, h];
  hcDark[`a-${name}`] = [0.86, sat * 0.7, h];
  hcDark[`a-${name}-tile`] = [0.26, name === "slate" ? 0.012 : 0.055, h];
}
AVATAR_HUES.forEach((h, i) => {
  hcLight[`av${i + 1}-ink`] = [0.28, 0.09, h];
  hcDark[`av${i + 1}-bg`] = [0.36, 0.085, h]; hcDark[`av${i + 1}-ink`] = [0.985, 0.015, h];
});

/* Derived roles (literal hex, so the contrast test can read them; never edit by hand). */
function derive(T) {
  T["tooltip-bg"] = T.ink; T["tooltip-ink"] = T.canvas;
  T["disabled-fill"] = T.sunken; T["disabled-ink"] = T["ink-3"]; T["disabled-line"] = T["line-strong"];
  T["mention-bg"] = T["mention-bg"] || T["wait-bg"]; T.selection = T["action-tint"];
  T["sheet-ink"] = T["sheet-ink"] || "#241e1a"; T["sheet-muted"] = T["sheet-muted"] || "#564e48"; T["sheet-line"] = T["sheet-line"] || "#e5e1dc";
  return T;
}
const hexed = (src) => Object.fromEntries(Object.entries(src).map(([k, v]) => [k, toHex(v)]));
const MODES = {
  light: derive(hexed(light)),
  dark: derive(hexed(dark)),
  "light-hc": derive(hexed({ ...light, ...hcLight })),
  "dark-hc": derive(hexed({ ...dark, ...hcDark })),
};
// The light paper stays identical in every mode (documents are documents).
for (const T of Object.values(MODES)) { T["sheet-ink"] = "#241e1a"; T["sheet-muted"] = "#564e48"; T["sheet-line"] = "#e5e1dc"; }

/* ---------------------------------------------------------------- measured pairs */
// floor: { n: normal floor, hc: high-contrast floor }; apca: { light, dark, hc } (text only)
const pairs = [];
const add = (role, fg, bg, n, hc, apcaF = null, kind = "text", note = "") => pairs.push({ role, fg, bg, n, hc, apcaF, kind, note });
const TEXT_SURFACES = ["canvas", "sidebar", "surface", "raised", "sunken", "overlay", "hero", "unread-bg", "action-tint"];
for (const s of TEXT_SURFACES) add("Primary text", "ink", s, 12, 15, { light: 90, dark: 85, hc: 90 });
add("Chat text in my bubble", "ink", "bubble-mine", 12, 15, { light: 90, dark: 85, hc: 90 });
add("Mention of you (chat)", "ink", "mention-bg", 12, 15, { light: 90, dark: 85, hc: 90 });
for (const s of TEXT_SURFACES) add("Secondary text", "ink-2", s, 7, 12, { light: 75, dark: 75, hc: 85 });
for (const s of [...TEXT_SURFACES, "bubble-mine"]) add("Meta / helper text", "ink-3", s, 4.5, 7, { light: 60, dark: 60, hc: 75 });
add("Disabled label (with a reason line)", "disabled-ink", "disabled-fill", 4.5, 7, { light: 60, dark: 60, hc: 75 });
add("Tooltip", "tooltip-ink", "tooltip-bg", 12, 15, { light: 90, dark: 85, hc: 90 });
add("Document sheet text", "sheet-ink", "sheet", 12, 12, { light: 90, dark: 90, hc: 90 });
add("Document sheet secondary", "sheet-muted", "sheet", 7, 7, { light: 75, dark: 75, hc: 75 });
add("Primary button label", "on-action", "action", 4.5, 7, { light: 60, dark: 60, hc: 70 });
add("Primary button label (hover)", "on-action", "action-hover", 4.5, 7, { light: 60, dark: 60, hc: 70 });
add("Primary button label (pressed)", "on-action", "action-press", 4.5, 7, { light: 60, dark: 60, hc: 70 });
add("Tonal button / selected nav", "action-tint-ink", "action-tint", 4.5, 7, { light: 60, dark: 60, hc: 75 });
for (const s of ["surface", "canvas", "raised", "hero"]) add("Link / action text", "action-ink", s, 4.5, 7, { light: 60, dark: 60, hc: 75 });
add("Destructive confirm label", "on-danger", "danger-fill", 4.5, 7, { light: 60, dark: 60, hc: 75 });
add("Count badge (needs you)", "count-ink", "count-bg", 4.5, 7, { light: 60, dark: 60, hc: 75 });
for (const t of ["ok", "wait", "bad", "info", "ai", "neutral"]) {
  add(`Status badge (${t})`, `${t}-ink`, `${t}-bg`, 4.5, 7, { light: 60, dark: 60, hc: 75 });
  add(`Status text on card (${t})`, `${t}-ink`, "surface", 4.5, 7, { light: 60, dark: 60, hc: 75 });
}
for (let i = 1; i <= 8; i++) add(`Avatar initials ${i}`, `av${i}-ink`, `av${i}-bg`, 6, 7, null);
for (const name of Object.keys(AREAS)) {
  add(`Area glyph on its tile (${name})`, `a-${name}`, `a-${name}-tile`, 3, 4.5, null, "non-text");
  add(`Area glyph in the sidebar (${name})`, `a-${name}`, "sidebar", 3, 4.5, null, "non-text");
}
for (const t of ["ok", "wait", "bad", "info", "ai", "neutral"]) add(`Status dot / icon / meter (${t})`, `${t}-solid`, "surface", 3, 4.5, null, "non-text");
for (const s of ["surface", "canvas", "raised", "sunken", "overlay", "sidebar"]) add("Input / checkbox border", "line-control", s, 3, 4.5, null, "non-text");
for (const s of ["surface", "canvas", "hero", "action-tint"]) add("Focus ring", "focus", s, 3, 4.5, null, "non-text");
for (const s of ["surface", "canvas", "hero"]) add("Primary button fill", "action", s, 3, 3, null, "non-text");
add("Count badge fill on the top bar", "count-bg", "canvas", 3, 3, null, "non-text");
add("Card border vs card", "line", "surface", { light: 1.2, dark: 1.5 }, 3, null, "non-text");
add("Card vs canvas", "surface", "canvas", { light: 1.04, dark: 1.12 }, { light: 1.04, dark: 1.12 }, null, "non-text");
add("Chart series 1 on card", "chart-1", "surface", 3, 3, null, "non-text");
add("Chart series 2 on card", "chart-2", "surface", 3, 3, null, "non-text");
add("Chart series 3 on card", "chart-3", "surface", { light: 2.5, dark: 3 }, 3, null, "non-text", "light: relief required (direct labels + table view)");
add("Chart series 4 on card", "chart-4", "surface", 3, 3, null, "non-text");
add("Chart series 5 on card", "chart-5", "surface", { light: 2, dark: 3 }, 3, null, "non-text", "light: relief required (direct labels + table view)");

const modeClass = (m) => (m.endsWith("-hc") ? "hc" : "n");
const themeOf = (m) => (m.startsWith("light") ? "light" : "dark");
let failed = 0;
const rows = pairs.map((p) => {
  const out = { ...p, modes: {} };
  for (const [m, T] of Object.entries(MODES)) {
    const fl = modeClass(m) === "hc" ? p.hc : p.n;
    const floor = typeof fl === "object" ? fl[themeOf(m)] : fl;
    const r = wcag(T[p.fg], T[p.bg]);
    const lc = Math.abs(apca(T[p.fg], T[p.bg]));
    const af = p.apcaF ? (modeClass(m) === "hc" ? p.apcaF.hc : p.apcaF[themeOf(m)]) : null;
    const ok = r >= floor - 1e-9 && (af === null || lc >= af);
    if (!ok) failed++;
    out.modes[m] = { fg: T[p.fg], bg: T[p.bg], r, lc, floor, af, ok };
  }
  return out;
});

/* ---------------------------------------------------------------- CSS */
// v2 compatibility names (every module keeps compiling; the v2 contrast test keeps reading literal hex).
const V2_ALIASES = {
  ground: "canvas", slab: "surface", "slab-2": "raised", "ink-muted": "ink-2", "ink-subtle": "ink-3", "control-line": "line-control",
  signal: "action", "signal-hover": "action-hover", "signal-foreground": "on-action", "signal-text": "action-ink", "signal-soft": "action-tint",
  ok: "ok-ink", "ok-soft": "ok-bg", "ok-dot": "ok-solid", warn: "wait-ink", "warn-soft": "wait-bg", "warn-dot": "wait-solid",
  bad: "bad-ink", "bad-soft": "bad-bg", "bad-dot": "bad-solid", "info-soft": "info-bg", "info-dot": "info-solid",
  ai: "ai-ink", "ai-soft": "ai-bg", "neutral-text": "neutral-ink", "neutral-soft": "neutral-bg", ring: "focus",
};
const SHADCN = {
  background: "canvas", foreground: "ink", "surface-sunken": "sunken", card: "surface", "card-foreground": "ink",
  popover: "overlay", "popover-foreground": "ink", primary: "action", "primary-foreground": "on-action",
  secondary: "raised", "secondary-foreground": "ink", muted: "raised", "muted-foreground": "ink-2", "subtle-foreground": "ink-3",
  accent: "raised", "accent-foreground": "ink", border: "line", "border-strong": "line-strong", input: "line-control", "input-fill": "surface",
  success: "ok-ink", "success-soft": "ok-bg", warning: "wait-ink", "warning-soft": "wait-bg",
  destructive: "bad-ink", "destructive-foreground": "on-danger", "destructive-soft": "bad-bg", info: "info-ink",
  "sidebar-foreground": "ink", "sidebar-primary": "action", "sidebar-primary-foreground": "on-action",
  "sidebar-accent": "action-tint", "sidebar-accent-foreground": "action-tint-ink", "sidebar-border": "line", "sidebar-ring": "focus",
};
const ORDER = Object.keys(MODES.light);
const v3Block = (T, keys = ORDER) => keys.filter((k) => T[k]).map((k) => `  --${k}: ${T[k]};`).join("\n");
const aliasBlock = (T, map) => Object.entries(map).map(([k, v]) => `  --${k}: ${T[v]};`).join("\n");
const SHADOWS = {
  light: `  --shadow-1: 0 1px 2px rgb(52 38 24 / 0.06), 0 1px 1px rgb(52 38 24 / 0.03);
  --shadow-2: 0 6px 16px -4px rgb(52 38 24 / 0.10), 0 2px 4px rgb(52 38 24 / 0.05);
  --shadow-3: 0 24px 48px -12px rgb(52 38 24 / 0.22), 0 8px 16px -6px rgb(52 38 24 / 0.10);
  --scrim: rgb(36 30 26 / 0.45);
  --wash: rgb(36 30 26 / 0.04);
  --wash-2: rgb(36 30 26 / 0.07);
  /* v2 shadow names (follow the theme through var()) */
  --shadow-slab: var(--shadow-1);
  --shadow-node: var(--shadow-1);
  --shadow-lift: var(--shadow-2);
  --shadow-sheet: var(--shadow-2);`,
  dark: `  --shadow-1: 0 1px 2px rgb(0 0 0 / 0.30);
  --shadow-2: 0 8px 20px -6px rgb(0 0 0 / 0.55), 0 2px 4px rgb(0 0 0 / 0.30);
  --shadow-3: 0 28px 56px -12px rgb(0 0 0 / 0.70), 0 8px 18px -6px rgb(0 0 0 / 0.45);
  --scrim: rgb(0 0 0 / 0.6);
  --wash: rgb(242 240 236 / 0.05);
  --wash-2: rgb(242 240 236 / 0.09);`,
};
const hcKeys = (mode) => {
  const over = mode === "light-hc" ? hcLight : hcDark;
  const keys = new Set(Object.keys(over));
  // derived roles that follow an overridden role
  for (const [d, src] of [["tooltip-bg", "ink"], ["tooltip-ink", "canvas"], ["disabled-fill", "sunken"], ["disabled-ink", "ink-3"], ["disabled-line", "line-strong"], ["mention-bg", "wait-bg"], ["selection", "action-tint"]]) if (keys.has(src)) keys.add(d);
  return [...keys];
};
// Both HC blocks must override the same keys, otherwise the light block would leak into dark.
const hcUnion = [...new Set([...hcKeys("light-hc"), ...hcKeys("dark-hc")])].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
const aliasesFor = (keys) => Object.fromEntries(Object.entries({ ...V2_ALIASES, ...SHADCN }).filter(([, v]) => keys.includes(v)));
const css = `/* ===== Portal v3 tokens: GENERATED by scripts/tokens.mjs (pnpm tokens). Do not edit by hand. =====
   Modes: :root (light, default) · .dark · [data-contrast="more"] (High contrast) on <html>.
   Every value is literal hex so tests/unit/token-contrast.test.ts can read it. */
:root {
  color-scheme: light;
  /* v3 roles */
${v3Block(MODES.light)}
  /* v2 names kept so every module compiles (map 1:1 onto v3 roles; remove in phase P10) */
${aliasBlock(MODES.light, V2_ALIASES)}
  /* shadcn aliases (components/ui) */
${aliasBlock(MODES.light, SHADCN)}
${SHADOWS.light}
}

.dark {
  color-scheme: dark;
${v3Block(MODES.dark)}
${aliasBlock(MODES.dark, V2_ALIASES)}
${aliasBlock(MODES.dark, SHADCN)}
${SHADOWS.dark}
}

/* High contrast: overrides only. Same key set in both blocks (light must never leak into dark). */
:root[data-contrast="more"]:not(.dark) {
${v3Block(MODES["light-hc"], hcUnion)}
${aliasBlock(MODES["light-hc"], aliasesFor(hcUnion))}
}

.dark[data-contrast="more"] {
${v3Block(MODES["dark-hc"], hcUnion)}
${aliasBlock(MODES["dark-hc"], aliasesFor(hcUnion))}
}
`;

/* ---------------------------------------------------------------- reports */
const f2 = (n) => n.toFixed(2);
const modeNames = { light: "Light", dark: "Dark", "light-hc": "Light HC", "dark-hc": "Dark HC" };
let full = "| Role | Pair | " + Object.values(modeNames).map((m) => `${m} (fg / bg) | ${m} ratio · Lc`).join(" | ") + " | Floor (normal / HC) | Result |\n";
full += "|---|---|" + Object.keys(modeNames).map(() => "---|---").join("|") + "|---|---|\n";
const floorText = (p) => {
  const t = (f) => (typeof f === "object" ? `${f.light}/${f.dark}` : `${f}`);
  const a = p.apcaF ? ` · Lc ${p.apcaF.light}/${p.apcaF.dark} (HC ${p.apcaF.hc})` : "";
  return `${t(p.n)}:1 / ${t(p.hc)}:1${a}`;
};
for (const r of rows) {
  const cells = Object.keys(modeNames).map((m) => { const x = r.modes[m]; return `${x.fg} / ${x.bg} | **${f2(x.r)}** · ${x.lc.toFixed(0)}`; });
  const ok = Object.values(r.modes).every((x) => x.ok);
  full += `| ${r.role}${r.note ? ` (${r.note})` : ""} | \`--${r.fg}\` on \`--${r.bg}\` | ${cells.join(" | ")} | ${floorText(r)} | ${ok ? "pass" : "**FAIL**"} |\n`;
}
const n = rows.length, nBad = rows.filter((r) => !Object.values(r.modes).every((x) => x.ok)).length;
const head = `**${n} pairs × 4 modes = ${n * 4} measurements; ${nBad} failing.** WCAG 2.x ratio in bold, APCA Lc after the dot (absolute value).\n\n`;

// Condensed summary for DIRECTION-V3.md: the pairs people actually read, worst case per role.
const pick = (role) => rows.filter((r) => r.role === role);
const worst = (rs, m) => rs.reduce((w, r) => (r.modes[m].r < w.modes[m].r ? r : w));
const SUMMARY_ROLES = ["Primary text", "Secondary text", "Meta / helper text", "Primary button label", "Primary button label (pressed)", "Tonal button / selected nav", "Link / action text", "Destructive confirm label", "Count badge (needs you)", "Status badge (wait)", "Status badge (bad)", "Status badge (ok)", "Status badge (info)", "Status badge (ai)", "Status badge (neutral)", "Disabled label (with a reason line)", "Input / checkbox border", "Focus ring", "Card border vs card"];
let summary = "| Role (worst surface) | Light | Dark | Light HC | Dark HC | Floors (normal / HC) |\n|---|---|---|---|---|---|\n";
for (const role of SUMMARY_ROLES) {
  const rs = pick(role);
  if (!rs.length) continue;
  const cells = Object.keys(modeNames).map((m) => { const w = worst(rs, m); const x = w.modes[m]; return `**${f2(x.r)}** · Lc ${x.lc.toFixed(0)} <br><sub>${x.fg} on ${x.bg}</sub>`; });
  summary += `| ${role} | ${cells.join(" | ")} | ${floorText(rs[0])} |\n`;
}
summary = `All ${n} pairs pass in all four modes (${n * 4} measurements, ${nBad} failing). Worst case per role below; the full table is in \`v3/DESIGN-TOKENS.md\` §6.\n\n` + summary;

// Palette tables (hex per mode) for DESIGN-TOKENS.md
const groups = [
  ["Surfaces", ["canvas", "sidebar", "surface", "raised", "sunken", "overlay", "hero", "bubble-mine", "unread-bg", "skeleton", "sheet"]],
  ["Lines", ["line", "line-strong", "line-control"]],
  ["Text", ["ink", "ink-2", "ink-3", "tooltip-bg", "tooltip-ink", "disabled-ink", "sheet-ink", "sheet-muted"]],
  ["Action (pressable things only)", ["action", "action-hover", "action-press", "on-action", "action-ink", "action-tint", "action-tint-ink", "focus", "danger-fill", "on-danger", "count-bg", "count-ink"]],
  ["Status tones (bg / ink / solid)", ["ok-bg", "ok-ink", "ok-solid", "wait-bg", "wait-ink", "wait-solid", "bad-bg", "bad-ink", "bad-solid", "info-bg", "info-ink", "info-solid", "ai-bg", "ai-ink", "ai-solid", "neutral-bg", "neutral-ink", "neutral-solid"]],
  ["Area glyphs and tiles (wayfinding only)", Object.keys(AREAS).flatMap((a) => [`a-${a}`, `a-${a}-tile`])],
  ["Avatar tints (initials when there is no photo)", AVATAR_HUES.flatMap((_, i) => [`av${i + 1}-bg`, `av${i + 1}-ink`])],
  ["Charts", ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5", "chart-1-soft", "chart-muted", "chart-grid", "chart-axis"]],
];
let palette = "";
for (const [title, keys] of groups) {
  palette += `\n**${title}**\n\n| Token | Light | Dark | Light HC | Dark HC |\n|---|---|---|---|---|\n`;
  for (const k of keys) {
    const v = Object.keys(modeNames).map((m) => `\`${MODES[m][k]}\``);
    palette += `| \`--${k}\` | ${v.join(" | ")} |\n`;
  }
}

// @theme inline colour mapping (Block B in DESIGN-TOKENS.md): every role, v2 name and shadcn alias becomes a Tailwind colour.
const themeKeys = [...new Set([...ORDER, ...Object.keys(V2_ALIASES), ...Object.keys(SHADCN), "scrim", "wash", "wash-2"])];
const themeInline = "@theme inline {\n" + themeKeys.map((k) => `  --color-${k}: var(--${k});`).join("\n") + "\n}\n";
const themeColors = "```css\n" + themeInline + "```";

/* ---------------------------------------------------------------- the app file */
// src/app/tokens.css = the four colour modes + their Tailwind colour mapping. globals.css imports it
// first, so every utility (`bg-canvas`, `text-ink-2`, `bg-slab`, `bg-primary` …) resolves to these roles.
const appCss = `${css}
/* Tailwind colour utilities for every role, v2 name and shadcn alias (bg-canvas, text-ink-2, bg-slab …). */
${themeInline}`;

const stale = !existsSync(APP_TOKENS) || readFileSync(APP_TOKENS, "utf8") !== appCss;
if (args.has("--check")) {
  if (stale) console.log("src/app/tokens.css is out of date. Run `pnpm tokens` and commit the result.");
} else if (stale) {
  writeFileSync(APP_TOKENS, appCss);
}

function fill(file, blocks) {
  if (!existsSync(file)) return false;
  let txt = readFileSync(file, "utf8");
  for (const [name, body] of Object.entries(blocks)) {
    const re = new RegExp(`(<!-- gen:${name} -->)[\\s\\S]*?(<!-- /gen:${name} -->)`);
    if (re.test(txt)) txt = txt.replace(re, `$1\n${body.trim()}\n$2`);
  }
  writeFileSync(file, txt);
  return true;
}
let docs = "";
if (args.has("--docs") && !existsSync(DESIGN)) {
  console.log("--docs: no local design notes folder; only src/app/tokens.css is managed.");
} else if (args.has("--docs")) {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(path.join(OUT, "tokens.css"), css);
  writeFileSync(path.join(OUT, "contrast.md"), head + full);
  writeFileSync(path.join(OUT, "tokens.json"), JSON.stringify(MODES, null, 1));
  const filledTokens = fill(path.join(DESIGN, "v3/DESIGN-TOKENS.md"), { "tokens-css": "```css\n" + css + "```", "theme-colors": themeColors, contrast: head + full, palette });
  const filledDir = fill(path.join(DESIGN, "DIRECTION-V3.md"), { "contrast-summary": summary, palette });
  docs = `${filledTokens ? ", DESIGN-TOKENS.md refreshed" : ""}${filledDir ? ", DIRECTION-V3.md refreshed" : ""}`;
}

const wrote = args.has("--check") ? (stale ? "src/app/tokens.css is STALE" : "src/app/tokens.css is current") : stale ? "src/app/tokens.css written" : "src/app/tokens.css unchanged";
console.log(`${n} pairs × 4 modes measured, ${nBad} pair(s) failing. ${wrote}${docs}.`);
for (const r of rows) for (const [m, x] of Object.entries(r.modes)) if (!x.ok) console.log(`FAIL [${m}] ${r.role} --${r.fg} on --${r.bg}: ${f2(x.r)}:1 Lc ${x.lc.toFixed(0)} (floor ${x.floor}${x.af ? " Lc " + x.af : ""}) ${x.fg} / ${x.bg}`);
process.exit(failed || (args.has("--check") && stale) ? 1 : 0);
