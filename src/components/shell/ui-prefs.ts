/**
 * Appearance switches that are not the colour theme (DIRECTION-V3 §2 R11, §9 Appearance menu,
 * DESIGN-TOKENS §4.1): High contrast, Text size, Reduce motion and occasional celebrations.
 *
 * They are attributes on <html> that the CSS reads (`data-contrast="more"`, `data-text="large"`,
 * `data-motion="reduce"`, `data-celebrate="off"`), resolved before first paint by the inline script
 * below from this browser's cache (`kw-ui-prefs`). "auto" contrast follows the computer's
 * `prefers-contrast: more`.
 *
 * Server persistence (additive `ui_preferences` columns so the choice follows the person to every
 * device, IMPLEMENTATION-PLAN P1 task 4) is a migration for the integrator; until it lands the choice
 * is kept per browser. Client-safe: no server imports.
 */
export type ContrastPref = "auto" | "more" | "normal";
export type TextSizePref = "default" | "large";
export type MotionPref = "auto" | "reduce";
export type CelebrationsPref = "on" | "off";

export interface UiPrefs {
  contrast: ContrastPref;
  textSize: TextSizePref;
  motion: MotionPref;
  celebrations: CelebrationsPref;
}

export const UI_PREFS_KEY = "kw-ui-prefs";
export const DEFAULT_UI_PREFS: UiPrefs = { contrast: "auto", textSize: "default", motion: "auto", celebrations: "on" };

/** Inline, before paint. Mirrors `applyUiPrefs`; kept dependency-free and tiny. */
export const UI_PREFS_SCRIPT = `(function(){try{var d=document.documentElement,p={};try{p=JSON.parse(localStorage.getItem("${UI_PREFS_KEY}")||"{}")||{}}catch(e){}var c=p.contrast||"auto";if(c==="more"||(c==="auto"&&window.matchMedia&&matchMedia("(prefers-contrast: more)").matches))d.setAttribute("data-contrast","more");if(p.textSize==="large")d.setAttribute("data-text","large");if(p.motion==="reduce")d.setAttribute("data-motion","reduce");if(p.celebrations==="off")d.setAttribute("data-celebrate","off")}catch(e){}})();`;

function normalise(raw: unknown): UiPrefs {
  const p = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof UiPrefs, string>>;
  return {
    contrast: p.contrast === "more" || p.contrast === "normal" ? p.contrast : "auto",
    textSize: p.textSize === "large" ? "large" : "default",
    motion: p.motion === "reduce" ? "reduce" : "auto",
    celebrations: p.celebrations === "off" ? "off" : "on",
  };
}

export function readUiPrefs(): UiPrefs {
  if (typeof window === "undefined") return DEFAULT_UI_PREFS;
  try {
    return normalise(JSON.parse(window.localStorage.getItem(UI_PREFS_KEY) ?? "{}"));
  } catch {
    return DEFAULT_UI_PREFS;
  }
}

export function writeUiPrefs(prefs: UiPrefs) {
  try {
    window.localStorage.setItem(UI_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Private mode or storage full: the attributes still apply for this page.
  }
}

/** Whether High contrast is in effect for these prefs on this computer. */
export function contrastIsOn(prefs: UiPrefs): boolean {
  if (prefs.contrast === "more") return true;
  if (prefs.contrast === "normal") return false;
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-contrast: more)").matches;
}

/** Put the prefs on <html> (the CSS does the rest). */
export function applyUiPrefs(prefs: UiPrefs) {
  if (typeof document === "undefined") return;
  const d = document.documentElement;
  const set = (name: string, value: string | null) => (value === null ? d.removeAttribute(name) : d.setAttribute(name, value));
  set("data-contrast", contrastIsOn(prefs) ? "more" : null);
  set("data-text", prefs.textSize === "large" ? "large" : null);
  set("data-motion", prefs.motion === "reduce" ? "reduce" : null);
  set("data-celebrate", prefs.celebrations === "off" ? "off" : null);
}
