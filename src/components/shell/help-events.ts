/**
 * Open the Help sheet from anywhere (avatar menu, phone Menu sheet, "More in Help" in a "What's this?"
 * popover, the sidebar footer). Help lives in the same place on every page (WCAG 3.2.6, DIRECTION-V3
 * §11.2). Client-safe; a window event so any component can ask without a shared provider.
 */
export type HelpSection = "start" | "getting-started" | "tours" | "find" | "glossary" | "shortcuts";

export const HELP_EVENT = "kw:help";

export function openHelp(section: HelpSection = "start") {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<HelpSection>(HELP_EVENT, { detail: section }));
}
