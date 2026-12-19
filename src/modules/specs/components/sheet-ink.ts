/**
 * Documents stay on a light sheet in every theme (DIRECTION-V3 R11). In dark mode the app's text and line
 * tokens are light, so inside a sheet they are pointed back at the sheet's own ink. Add to a PaperSheet's
 * className. (Wished-for primitive: PaperSheet doing this itself, see the documents rollout report.)
 */
export const SHEET_INK =
  "dark:[--ink:var(--sheet-ink)] dark:[--ink-2:var(--sheet-muted)] dark:[--ink-3:var(--sheet-muted)] dark:[--ink-muted:var(--sheet-muted)] dark:[--ink-subtle:var(--sheet-muted)] dark:[--line:var(--sheet-line)] dark:[--line-strong:var(--sheet-line)] dark:[--surface:var(--sheet)] dark:[--raised:color-mix(in_oklab,var(--sheet-line)_45%,var(--sheet))]";
