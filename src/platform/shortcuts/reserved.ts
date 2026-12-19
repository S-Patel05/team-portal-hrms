/**
 * Key combinations the portal never binds and never lets anyone record (research NOTES §2.4).
 * "hard": the browser or operating system takes them before the page sees them.
 * "soft": the page could catch them, but people rely on the browser behaviour.
 * CLIENT-SAFE data; used by the recorder and by a test that fails if a default hits the list.
 */
import { parseBinding, pressKey, type Platform, type Press } from "./keys";

export interface ReservedCombo {
  /** Portable press, e.g. "Mod+W". */
  keys: string;
  platforms: "all" | Platform;
  level: "hard" | "soft";
  owner: "browser" | "computer";
  /** What it does, completing "…uses ⌘W to …". */
  does: string;
}

const r = (keys: string, does: string, level: ReservedCombo["level"] = "hard", platforms: ReservedCombo["platforms"] = "all", owner: ReservedCombo["owner"] = "browser"): ReservedCombo => ({ keys, platforms, level, owner, does });

export const RESERVED: ReservedCombo[] = [
  // Browser, cannot be caught (Chromium IsReservedCommandOrKey, Firefox reserved keys).
  r("Mod+W", "close the tab"),
  r("Mod+Shift+W", "close the window"),
  r("Mod+T", "open a new tab"),
  r("Mod+Shift+T", "reopen the last closed tab"),
  r("Mod+N", "open a new window"),
  r("Mod+Shift+N", "open a private window"),
  r("Mod+Shift+P", "open a private window"),
  r("Mod+Q", "quit the browser", "hard", "mac"),
  r("Mod+Shift+Q", "quit the browser", "hard", "other"),
  r("Mod+Tab", "switch tabs", "hard", "other"),
  r("Mod+Shift+Tab", "switch tabs", "hard", "other"),
  r("Ctrl+Tab", "switch tabs", "hard", "mac"),
  r("Ctrl+Shift+Tab", "switch tabs", "hard", "mac"),
  r("Mod+PageUp", "switch tabs", "hard", "other"),
  r("Mod+PageDown", "switch tabs", "hard", "other"),
  r("Mod+Alt+ArrowLeft", "switch tabs", "hard", "mac"),
  r("Mod+Alt+ArrowRight", "switch tabs", "hard", "mac"),
  r("Mod+F4", "close the tab", "hard", "other"),
  r("Alt+F4", "close the window", "hard", "other", "computer"),
  r("Shift+Escape", "open the task manager", "hard", "other"),
  // Operating system.
  r("Alt+Tab", "switch apps", "hard", "other", "computer"),
  r("Mod+Escape", "open the Start menu", "hard", "other", "computer"),
  r("Mod+Shift+Escape", "open the Task Manager", "hard", "other", "computer"),
  r("Mod+Tab", "switch apps", "hard", "mac", "computer"),
  r("Mod+Space", "open Spotlight search", "hard", "mac", "computer"),
  r("Ctrl+Space", "switch the keyboard language", "hard", "mac", "computer"),
  r("Mod+H", "hide the browser", "hard", "mac", "computer"),
  r("Mod+M", "minimise the window", "hard", "mac", "computer"),
  r("Mod+`", "switch windows", "hard", "mac", "computer"),
  r("Mod+Alt+Escape", "force-quit apps", "hard", "mac", "computer"),
  r("Mod+Shift+3", "take a screenshot", "hard", "mac", "computer"),
  r("Mod+Shift+4", "take a screenshot", "hard", "mac", "computer"),
  r("Mod+Shift+5", "take a screenshot", "hard", "mac", "computer"),
  r("Mod+Ctrl+Q", "lock the screen", "hard", "mac", "computer"),
  r("Mod+Ctrl+Space", "open the emoji picker", "hard", "mac", "computer"),
  r("Ctrl+ArrowLeft", "move between desktops", "hard", "mac", "computer"),
  r("Ctrl+ArrowRight", "move between desktops", "hard", "mac", "computer"),
  r("Ctrl+ArrowUp", "open Mission Control", "hard", "mac", "computer"),
  r("Ctrl+ArrowDown", "show the app’s windows", "hard", "mac", "computer"),
  // ⌘⇧[ and ⌘⇧] (switch tabs) record as ⌘{ and ⌘} because Shift is part of the symbol.
  r("Mod+{", "switch tabs", "hard", "mac"),
  r("Mod+}", "switch tabs", "hard", "mac"),
  // Browser, catchable but expected (block by default).
  // Copy, paste and editing: a shortcut here would stop people copying text from tables and chat.
  r("Mod+C", "copy", "soft"),
  r("Mod+V", "paste", "soft"),
  r("Mod+X", "cut", "soft"),
  r("Mod+A", "select everything", "soft"),
  r("Mod+Z", "undo", "soft"),
  r("Mod+Shift+Z", "redo", "soft"),
  r("Mod+E", "search the web", "soft"),
  r("Mod+ArrowLeft", "go back", "soft", "mac"),
  r("Mod+ArrowRight", "go forward", "soft", "mac"),
  r("F1", "open help", "soft"),
  r("F3", "find the next match", "soft"),
  r("F7", "turn on caret browsing", "soft"),
  r("Shift+F10", "open the right-click menu", "soft"),
  r("Mod+L", "go to the address bar", "soft"),
  r("Mod+D", "bookmark the page", "soft"),
  r("Mod+F", "find on the page", "soft"),
  r("Mod+G", "find the next match", "soft"),
  r("Mod+H", "open history", "soft", "other"),
  r("Mod+J", "open downloads", "soft"),
  r("Mod+O", "open a file", "soft"),
  r("Mod+P", "print", "soft"),
  r("Mod+R", "reload the page", "soft"),
  r("Mod+S", "save the page", "soft"),
  r("Mod+U", "view the page source", "soft"),
  r("Mod+Y", "open history", "soft"),
  r("Mod+Plus", "zoom in", "soft"),
  r("Mod+=", "zoom in", "soft"),
  r("Mod+-", "zoom out", "soft"),
  r("Mod+0", "reset the zoom", "soft"),
  ...["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => r(`Mod+${d}`, "jump to a tab", "soft")),
  r("Mod+[", "go back", "soft", "mac"),
  r("Mod+]", "go forward", "soft", "mac"),
  r("Alt+ArrowLeft", "go back", "soft", "other"),
  r("Alt+ArrowRight", "go forward", "soft", "other"),
  r("Mod+Shift+I", "open developer tools", "soft"),
  r("Mod+Shift+J", "open the console", "soft"),
  r("Mod+Shift+C", "inspect the page", "soft"),
  r("Mod+Shift+K", "open the console", "soft"),
  r("Mod+Shift+M", "switch profiles", "soft"),
  r("Mod+Shift+B", "show the bookmarks bar", "soft"),
  r("Mod+Shift+O", "open bookmarks", "soft"),
  r("Mod+Shift+A", "search your tabs", "soft"),
  r("Mod+Shift+R", "reload without the cache", "soft"),
  r("Mod+Shift+Delete", "clear browsing data", "soft"),
  r("F5", "reload the page", "soft"),
  r("F6", "go to the address bar", "soft"),
  r("F11", "go full screen", "soft"),
  r("F12", "open developer tools", "soft"),
];

const compiled = RESERVED.map((c) => ({ combo: c, press: parseBinding(c.keys)![0]! }));

/** The reserved combination this press hits on this platform, if any (hard wins over soft). */
export function reservedFor(press: Press, platform: Platform): ReservedCombo | null {
  const k = pressKey(press, platform);
  let soft: ReservedCombo | null = null;
  for (const { combo, press: rp } of compiled) {
    if (combo.platforms !== "all" && combo.platforms !== platform) continue;
    if (pressKey(rp, platform) !== k) continue;
    if (combo.level === "hard") return combo;
    soft ??= combo;
  }
  return soft;
}

/** The reserved combination on EITHER platform (bindings are portable between a Mac and a PC). */
export function reservedAnywhere(press: Press, platform: Platform): { combo: ReservedCombo; platform: Platform } | null {
  const here = reservedFor(press, platform);
  if (here) return { combo: here, platform };
  const otherPlatform: Platform = platform === "mac" ? "other" : "mac";
  const there = reservedFor(press, otherPlatform);
  return there ? { combo: there, platform: otherPlatform } : null;
}
