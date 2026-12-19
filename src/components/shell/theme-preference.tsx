"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTheme } from "next-themes";
import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { withViewTransition } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/switch";
import { applyUiPrefs, contrastIsOn, DEFAULT_UI_PREFS, readUiPrefs, UI_PREFS_KEY, writeUiPrefs, type UiPrefs } from "./ui-prefs";

export type ThemeChoice = "light" | "dark" | "system";
/** "Match my computer" is the visible name of `system` everywhere (DIRECTION-V3 §3 Q21, P1 task 4). */
export const THEME_OPTIONS: { value: ThemeChoice; label: string; icon: LucideIcon }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Match my computer", icon: Monitor },
];

type Save = (input: { theme: ThemeChoice }) => Promise<unknown>;
type Ctx = {
  theme: ThemeChoice;
  choose: (next: ThemeChoice) => void;
  prefs: UiPrefs;
  setPref: <K extends keyof UiPrefs>(key: K, value: UiPrefs[K]) => void;
};
const Ctx = createContext<Ctx | null>(null);

/** The non-theme switches (High contrast, Text size, Reduce motion, celebrations), kept in this browser. */
function useLocalUiPrefs() {
  const [prefs, setPrefs] = useState<UiPrefs>(DEFAULT_UI_PREFS);
  useEffect(() => {
    // Read after mount (the server cannot see localStorage); the pre-paint script already applied them.
    const sync = () => setPrefs(readUiPrefs());
    sync();
    const onStorage = (e: StorageEvent) => {
      if (e.key !== UI_PREFS_KEY) return;
      const next = readUiPrefs();
      setPrefs(next);
      applyUiPrefs(next);
    };
    // "Auto" High contrast follows the computer's setting live.
    const mq = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-contrast: more)") : null;
    const onContrast = () => applyUiPrefs(readUiPrefs());
    window.addEventListener("storage", onStorage);
    mq?.addEventListener("change", onContrast);
    return () => {
      window.removeEventListener("storage", onStorage);
      mq?.removeEventListener("change", onContrast);
    };
  }, []);
  const setPref = useCallback(<K extends keyof UiPrefs>(key: K, value: UiPrefs[K]) => {
    setPrefs((current) => {
      const next = { ...current, [key]: value };
      writeUiPrefs(next);
      window.dispatchEvent(new Event("kw:appearance"));
      applyUiPrefs(next);
      return next;
    });
  }, []);
  return { prefs, setPref };
}

/**
 * Per-person theme (DIRECTION-V3 §9 Appearance): the saved choice follows the person to every
 * device. localStorage (next-themes) stays the no-flash cache; on load the server's choice wins when
 * the person has one. `save` is the server action (omitted in view-as sessions). The other Appearance
 * switches live in `prefs` (see ui-prefs.ts).
 */
export function ThemePreferenceProvider({ initial, save, children }: { initial: ThemeChoice | null; save?: Save; children: ReactNode }) {
  const { theme, setTheme } = useTheme();
  const { prefs, setPref } = useLocalUiPrefs();
  useEffect(() => {
    if (initial && initial !== theme) setTheme(initial);
    // Only when the saved value changes (sign-in, another device saved it); not on every local toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);
  const choose = useCallback(
    (next: ThemeChoice) => {
      withViewTransition(() => setTheme(next));
      window.dispatchEvent(new Event("kw:appearance"));
      void save?.({ theme: next }).catch(() => undefined);
    },
    [save, setTheme],
  );
  const value = useMemo(() => ({ theme: ((theme as ThemeChoice | undefined) ?? "light") as ThemeChoice, choose, prefs, setPref }), [theme, choose, prefs, setPref]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Current choice and a setter that also saves it for the person (falls back to this browser only). */
export function useThemeChoice() {
  const ctx = useContext(Ctx);
  const { theme, setTheme } = useTheme();
  return ctx ?? { theme: ((theme as ThemeChoice | undefined) ?? "light") as ThemeChoice, choose: (next: ThemeChoice) => withViewTransition(() => setTheme(next)) };
}

/** High contrast, Text size, Reduce motion and celebrations, with a setter that applies at once. */
export function useUiPrefs() {
  const ctx = useContext(Ctx);
  const local = useLocalUiPrefs();
  return ctx ? { prefs: ctx.prefs, setPref: ctx.setPref } : local;
}

/** One Appearance row: label and one plain line on the left, the control on the right. */
function PrefRow({ id, label, help, control }: { id: string; label: string; help: string; control: ReactNode }) {
  return (
    <div className="flex min-h-14 items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <label htmlFor={id} className="block text-ui font-semibold text-ink">
          {label}
        </label>
        <p className="mt-0.5 text-meta text-ink-2">{help}</p>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

/**
 * Appearance (Settings and Profile; DIRECTION-V3 §9, SURFACE-GUIDE §15): Light · Dark · Match my
 * computer as radio cards, then High contrast, Text size, Reduce motion and Show occasional
 * celebrations. Every change applies at once.
 */
export function AppearanceSettings() {
  const { theme, choose } = useThemeChoice();
  const { prefs, setPref } = useUiPrefs();
  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label="Theme" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {THEME_OPTIONS.map((o) => {
          const Icon = o.icon;
          const on = theme === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => choose(o.value)}
              className={cn(
                "kw-control kw-press flex min-h-12 items-center gap-3 rounded-[var(--r-control)] border px-3.5 text-left text-ui font-medium",
                on ? "border-action bg-action-tint text-action-tint-ink" : "border-line-strong bg-surface text-ink fine:hover:bg-raised",
              )}
            >
              <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-full", on ? "bg-surface text-action-ink" : "bg-raised text-ink-2")}>
                <Icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">{o.label}</span>
            </button>
          );
        })}
      </div>
      <div className="divide-y divide-line border-t border-line">
        <PrefRow
          id="pref-contrast"
          label="High contrast"
          help="Darker text and stronger borders. Turns on by itself if your computer asks for it."
          control={<Switch id="pref-contrast" checked={contrastIsOn(prefs)} onCheckedChange={(on) => setPref("contrast", on ? "more" : contrastIsOn({ ...prefs, contrast: "auto" }) ? "normal" : "auto")} />}
        />
        <PrefRow
          id="pref-text"
          label="Large text"
          help="Makes every word on every page a little bigger."
          control={<Switch id="pref-text" checked={prefs.textSize === "large"} onCheckedChange={(on) => setPref("textSize", on ? "large" : "default")} />}
        />
        <PrefRow
          id="pref-motion"
          label="Reduce motion"
          help="Changes happen at once, without movement."
          control={<Switch id="pref-motion" checked={prefs.motion === "reduce"} onCheckedChange={(on) => setPref("motion", on ? "reduce" : "auto")} />}
        />
        <PrefRow
          id="pref-celebrate"
          label="Show occasional celebrations"
          help="A small moment when your inbox is clear or leave is approved."
          control={<Switch id="pref-celebrate" checked={prefs.celebrations === "on"} onCheckedChange={(on) => setPref("celebrations", on ? "on" : "off")} />}
        />
      </div>
    </div>
  );
}
