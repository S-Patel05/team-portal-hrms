"use client";

import Link from "next/link";
import { BellRing, CircleHelp, Contrast, Keyboard, LogOut, Monitor, Moon, Palette, PartyPopper, Puzzle, Rabbit, Sun, Type, UserRound } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { signOut } from "@/platform/auth/client";
import { ROLE_LABELS } from "@/platform/authz/permissions";
import type { ActorDTO } from "@/platform/authz/actor";
import { cn } from "@/lib/utils";
import { cityOf } from "./city";
import { openHelp } from "./help-events";
import { openShortcuts } from "./shortcuts-dialog";
import { contrastIsOn } from "./ui-prefs";
import { useThemeChoice, useUiPrefs, type ThemeChoice } from "./theme-preference";
import { ShortcutHint } from "./shortcut-keys";
import { initialsOf, UserAvatar } from "./user-avatar";
import { useMediaQuery } from "./use-media";

const THEMES: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Match my computer", icon: Monitor },
];

/**
 * The avatar menu (DIRECTION-V3 §9, SURFACE-GUIDE §2): Profile · Appearance (Light · Dark · Match my
 * computer · High contrast · Large text · Reduce motion · Show occasional celebrations, applied at once)
 * · Notification settings · Connected devices · Keyboard shortcuts (keyboard devices) · Help · Sign out.
 */
export function UserMenu({ actor, className }: { actor: ActorDTO; className?: string }) {
  const { theme, choose } = useThemeChoice();
  const { prefs, setPref } = useUiPrefs();
  const narrow = useMediaQuery("(max-width: 639px)");
  const appearance = (
    <>
      <DropdownMenuLabel>Theme</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={theme} onValueChange={(v) => choose(v as ThemeChoice)}>
        {THEMES.map((t) => {
          const Icon = t.icon;
          return (
            <DropdownMenuRadioItem key={t.value} value={t.value} onSelect={(e) => e.preventDefault()}>
              <Icon /> {t.label}
            </DropdownMenuRadioItem>
          );
        })}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuCheckboxItem
        checked={contrastIsOn(prefs)}
        onSelect={(e) => e.preventDefault()}
        onCheckedChange={(on) => setPref("contrast", on ? "more" : contrastIsOn({ ...prefs, contrast: "auto" }) ? "normal" : "auto")}
      >
        <Contrast /> High contrast
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={prefs.textSize === "large"} onSelect={(e) => e.preventDefault()} onCheckedChange={(on) => setPref("textSize", on ? "large" : "default")}>
        <Type /> Large text
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={prefs.motion === "reduce"} onSelect={(e) => e.preventDefault()} onCheckedChange={(on) => setPref("motion", on ? "reduce" : "auto")}>
        <Rabbit /> Reduce motion
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={prefs.celebrations === "on"} onSelect={(e) => e.preventDefault()} onCheckedChange={(on) => setPref("celebrations", on ? "on" : "off")}>
        <PartyPopper /> Show occasional celebrations
      </DropdownMenuCheckboxItem>
    </>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "kw-control grid size-11 place-items-center rounded-full transition-shadow duration-(--dur-hover) fine:hover:ring-2 fine:hover:ring-line-strong",
          className,
        )}
        aria-label={`${initialsOf(actor.name)}, your account, appearance and help`}
      >
        <UserAvatar name={actor.name} src={actor.image} size="sm" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel className="flex items-center gap-3 py-2.5">
          <UserAvatar name={actor.name} src={actor.image} size="md" />
          <span className="min-w-0">
            <span className="block truncate text-ui font-semibold text-ink">{actor.name}</span>
            <span className="block truncate text-meta font-normal text-ink-2">{actor.email}</span>
            <span className="mt-0.5 block text-meta font-normal text-ink-2">
              {ROLE_LABELS[actor.role]} · {cityOf(actor.timezone)}
            </span>
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem asChild>
            <Link href="/profile">
              <UserRound /> Profile
            </Link>
          </DropdownMenuItem>
          {narrow ? (
            // Phones: the menu is nearly as wide as the screen, so a side submenu would open off-screen.
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup aria-label="Appearance">{appearance}</DropdownMenuGroup>
              <DropdownMenuSeparator />
            </>
          ) : (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Palette /> Appearance
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-64">{appearance}</DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuItem asChild>
            <Link href="/notifications?tab=preferences">
              <BellRing /> Notification settings
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/settings/devices">
              <Puzzle /> Connected devices
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openShortcuts()} className="hidden fine:flex">
            <Keyboard /> Keyboard shortcuts
            <ShortcutHint id="general.shortcuts" className="ml-auto" />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openHelp()}>
            <CircleHelp /> Help
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
