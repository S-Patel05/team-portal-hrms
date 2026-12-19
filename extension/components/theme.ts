import { useEffect } from "react";
import type { MeResponse } from "@kw/contract";
import type { ThemeSetting } from "@/lib/storage";

const CACHE_KEY = "kw-theme";

/** Light, Dark or the computer's choice: Options wins, else the portal's saved theme, else the system (NOTES §9). */
export function resolveTheme(setting: ThemeSetting, portalTheme: MeResponse["theme"] | undefined, systemDark: boolean): "light" | "dark" {
  const choice = setting === "portal" ? (portalTheme ?? "system") : setting;
  if (choice === "system") return systemDark ? "dark" : "light";
  return choice;
}

function apply(theme: "light" | "dark") {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.style.colorScheme = theme;
  try {
    localStorage.setItem(CACHE_KEY, theme);
  } catch {
    /* storage blocked */
  }
}

/** Before React renders: the last resolved theme (no flash of the wrong one). */
export function applyBootTheme(): void {
  let cached: string | null = null;
  try {
    cached = localStorage.getItem(CACHE_KEY);
  } catch {
    /* storage blocked */
  }
  const systemDark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  apply(cached === "dark" || cached === "light" ? cached : systemDark ? "dark" : "light");
}

export function useTheme(setting: ThemeSetting, portalTheme: MeResponse["theme"] | undefined): void {
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const update = () => apply(resolveTheme(setting, portalTheme, mq.matches));
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [setting, portalTheme]);
}
