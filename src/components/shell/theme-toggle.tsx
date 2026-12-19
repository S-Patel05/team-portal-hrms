"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useShortcutBindings } from "@/platform/shortcuts/context";
import { ShortcutKeys } from "./shortcut-keys";
import { useThemeChoice, type ThemeChoice } from "./theme-preference";

/**
 * Theme (DIRECTION-V2 §2.1): Light is the default, Dark and Match system are options. The choice
 * is saved for the person (follows them across devices) with this browser as the no-flash cache.
 * The switch is a 200ms crossfade through the View Transitions API.
 */
export function ThemeToggle() {
  const { theme, choose } = useThemeChoice();
  const change = (next: string) => choose(next as ThemeChoice);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Change theme">
          <Sun className="dark:hidden" />
          <Moon className="hidden dark:block" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme} onValueChange={change}>
          <DropdownMenuRadioItem value="light">
            <Sun /> Light
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            <Moon /> Dark
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">
            <Monitor /> Match system
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <ThemeKeyHint />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "Switch light/dark: Shift D", the person's own key for it, on keyboard devices only. */
function ThemeKeyHint() {
  const bindings = useShortcutBindings("general.theme", { forHints: true });
  if (bindings.length === 0) return null;
  return (
    <p className="hidden items-center justify-between gap-2 border-t border-line px-2 pt-2 pb-1 text-2xs text-ink-muted fine:flex">
      <span className="min-w-0">Quick switch</span>
      <ShortcutKeys bindings={bindings} max={1} className="shrink-0 flex-nowrap" />
    </p>
  );
}
