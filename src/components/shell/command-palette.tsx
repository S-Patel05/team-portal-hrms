"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { defaultFilter } from "cmdk";
import { Clock3, Contrast, Keyboard, LogOut, Monitor, Moon, Sparkles, Sun, Type, UserRound } from "lucide-react";
import { Command, CommandDialog, CommandEmpty, CommandFooter, CommandGroup, CommandInput, CommandItem, CommandList, CommandMeta, CommandShortcut } from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { matchNav, NAV_ITEMS, NAV_SECTIONS, navAllows, type NavItem } from "@/config/nav";
import { modulePaletteActions } from "@/modules/palette-registry";
import { signOut } from "@/platform/auth/client";
import type { PaletteAction } from "@/platform/palette";
import { cn } from "@/lib/utils";
import { isCharacterKeyBinding, type Binding } from "@/platform/shortcuts/keys";
import { useShortcutsOptional } from "@/platform/shortcuts/context";
import { searchPeople } from "./actions";
import { AREA_GLYPH } from "./area";
import { visitedKey } from "./getting-started";
import { restorePaletteFocus, usePalette } from "./palette-context";
import { useThemeChoice, useUiPrefs } from "./theme-preference";
import { contrastIsOn } from "./ui-prefs";
import { usePaletteRunner } from "./palette-runner";
import { ShortcutKeys } from "./shortcut-keys";
import { openShortcuts } from "./shortcuts-dialog";
import { PaletteCapture } from "@/modules/myspace/components/palette-capture";

type Person = { id: string; name: string; designation: string; code: string; timezone: string };

/** Pages and records rank before actions; actions before appearance (DIRECTION-V3 §9 Command palette). */
const WEIGHT: Record<string, number> = { page: 1, person: 0.97, lead: 1.05, action: 0.9, pref: 0.85 };
/** Below this, a "match" is letters scattered across a long description ("transfer" in "payroll trend… reports"): noise. */
const NOISE = 0.15;
/** A match in an item's own name beats one in its description or keywords, so "transfer" finds Transfer first. */
const rank = (value: string, search: string, keywords?: string[]) => {
  const label = value.slice(value.indexOf(":") + 1);
  const all = defaultFilter(label, search, keywords);
  const own = defaultFilter(label, search);
  const score = own > 0 ? Math.max(all, own) + 0.1 : all;
  return score < NOISE ? 0 : score * (WEIGHT[value.split(":")[0]!] ?? 0.8);
};

/** What most people open first, by what they can see (before they type). */
const SUGGESTED = ["/inbox", "/tasks", "/leave", "/attendance", "/my/salary", "/team/now", "/eod/team", "/approvals", "/payroll", "/chat"];

function recentPages(perms: Set<string>): NavItem[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(visitedKey()) ?? "[]");
    const out: NavItem[] = [];
    for (const v of Array.isArray(raw) ? raw : []) {
      if (typeof v !== "string") continue;
      const item = matchNav(v.split("?")[0]!);
      if (item && item.href !== "/dashboard" && navAllows(item, perms) && !out.includes(item)) out.push(item);
      if (out.length === 4) break;
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * The command palette (DIRECTION-V3 §9): opens from the visible search field, ⌘/Ctrl+K or "/". Before
 * you type: Recent and Suggested for you. While you type: pages first (searched in local words too,
 * "chutti", "payslip", "time off"), then people, then actions, then appearance. Opens with no animation.
 * Work names only. Footer: "↑↓ move · ↵ open · esc close".
 */
export function CommandPalette({ permissions, readOnly, actorName, timeZone }: { permissions: string[]; readOnly: boolean; actorName?: string; timeZone?: string }) {
  const { open, setOpen, returnFocusRef } = usePalette();
  const router = useRouter();
  const { choose } = useThemeChoice();
  const { prefs, setPref } = useUiPrefs();
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [recent, setRecent] = useState<NavItem[]>([]);
  const { run: runAction } = usePaletteRunner();
  const shortcuts = useShortcutsOptional();
  const perms = useMemo(() => new Set(permissions), [permissions]);
  const canSearchPeople = perms.has("people.read");

  const searching = canSearchPeople && query.trim().length >= 2;
  const shownPeople = searching ? people : [];
  const typing = query.trim().length > 0;

  useEffect(() => {
    if (!searching) return;
    const t = setTimeout(async () => {
      const r = await searchPeople({ q: query });
      if (r.ok) setPeople(r.data);
    }, 180);
    return () => clearTimeout(t);
  }, [query, searching]);

  const navItems = NAV_ITEMS.filter((i) => navAllows(i, perms));
  const suggested = SUGGESTED.map((href) => navItems.find((i) => i.href === href)).filter((i): i is NavItem => !!i && !recent.includes(i)).slice(0, 5);
  const actions = modulePaletteActions.filter((a) => (!a.permission || perms.has(a.permission)) && (!a.visible || a.visible(perms)) && !(readOnly && a.run));

  // A weak match must not look like a page exists (cmdk still lists fuzzy hits): say so first, and when
  // the word belongs to a money page this person cannot open, point to their own pay instead.
  const needle = query.trim().toLowerCase();
  const strongly = (i: NavItem) => [i.title, ...(i.keywords ?? [])].some((w) => w.toLowerCase().includes(needle));
  const noPage =
    needle.length >= 3 && !navItems.some(strongly) && !actions.some((a) => a.label.toLowerCase().includes(needle))
      ? {
          payHint: perms.has("salary.self") && NAV_ITEMS.some((i) => strongly(i) && !navAllows(i, perms) && (i.section === "pay" || /^\/(finance|payroll)/.test(i.href)) && i.href !== "/my/salary"),
        }
      : null;

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  const run = (a: PaletteAction) => {
    setOpen(false);
    runAction(a);
  };

  // The person's own keys (KEY-01/02): each row shows the shortcut that does the same thing.
  const keys = useMemo(() => {
    const byPalette = new Map<string, Binding[]>();
    const byHref = new Map<string, Binding[]>();
    const byId = new Map<string, Binding[]>();
    if (!shortcuts || !shortcuts.prefs.hints) return { byPalette, byHref, byId };
    for (const sa of shortcuts.actions) {
      const list = (shortcuts.bindings.get(sa.id) ?? []).filter((b) => shortcuts.prefs.singleKey || !isCharacterKeyBinding(b));
      if (!list.length) continue;
      byId.set(sa.id, list);
      if (sa.handler.kind === "palette") byPalette.set(sa.handler.paletteId, list);
      if (sa.handler.kind === "href") byHref.set(sa.handler.href, list);
    }
    return { byPalette, byHref, byId };
  }, [shortcuts]);

  const keycaps = (bindings: Binding[] | undefined, legacy?: string) => {
    if (bindings?.length) {
      return (
        <CommandShortcut>
          <ShortcutKeys bindings={bindings} max={1} />
        </CommandShortcut>
      );
    }
    if (!shortcuts && legacy) {
      return (
        <CommandShortcut>
          {legacy.split(" ").map((k, i) => (
            <Kbd key={i}>{k}</Kbd>
          ))}
        </CommandShortcut>
      );
    }
    return null;
  };

  const pageItem = (nav: NavItem, meta?: string) => {
    const Icon = nav.icon;
    const section = NAV_SECTIONS.find((s) => s.id === nav.section)?.title;
    return (
      <CommandItem key={`page-${nav.href}`} value={`page:${nav.title}`} keywords={[nav.description, ...(nav.keywords ?? [])]} onSelect={() => go(nav.href)}>
        <Icon className={cn(AREA_GLYPH[nav.hue], "[[data-selected=true]_&]:text-current")} />
        <span className="min-w-0 truncate">{nav.title}</span>
        <CommandMeta>{meta ?? section ?? "Page"}</CommandMeta>
        {keycaps(keys.byHref.get(nav.href))}
      </CommandItem>
    );
  };

  const actionItem = (a: PaletteAction) => {
    const Icon = a.icon ?? Sparkles;
    return (
      <CommandItem key={a.id} value={`${a.lead ? "lead" : "action"}:${a.label}`} keywords={[a.group, ...(a.keywords ?? [])]} onSelect={() => run(a)}>
        <Icon />
        <span className="min-w-0 truncate">{a.label}</span>
        <CommandMeta>{a.href ? "opens a page" : a.group}</CommandMeta>
        {keycaps(keys.byPalette.get(a.id), a.shortcut)}
      </CommandItem>
    );
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setRecent(recentPages(perms));
        else setQuery("");
      }}
      title="Search"
      description="Search people, pages and requests, or run an action"
      onCloseAutoFocus={restorePaletteFocus(returnFocusRef)}
    >
      <Command filter={rank}>
        <CommandInput placeholder="Search people, pages and requests…" value={query} onValueChange={setQuery} />
        <CommandList>
          {/* With 2+ characters the My space rows ("Add to-do: …") always show, so there is never nothing to pick. */}
          {(readOnly || !timeZone || query.trim().length < 2) && (
            <CommandEmpty>
              Nothing matches “{query}”. Try a shorter word, or a person’s first name.
            </CommandEmpty>
          )}

          {!typing ? (
            <>
              {recent.length > 0 && <CommandGroup heading="Recent">{recent.map((n) => pageItem(n, "Opened recently"))}</CommandGroup>}
              {suggested.length > 0 && <CommandGroup heading="Suggested for you">{suggested.map((n) => pageItem(n))}</CommandGroup>}
              <CommandGroup heading="Appearance">
                <CommandItem value="pref:Dark" onSelect={() => { choose("dark"); setOpen(false); }}>
                  <Moon /> Dark
                </CommandItem>
                <CommandItem value="pref:Light" onSelect={() => { choose("light"); setOpen(false); }}>
                  <Sun /> Light
                </CommandItem>
              </CommandGroup>
            </>
          ) : (
            <>
              {noPage && (
                <p role="status" className="px-3 pt-2.5 pb-1 text-meta text-ink-2">
                  No page called “{query.trim()}”.{noPage.payHint ? " Your own pay is in My salary." : " Closest matches are below."}
                </p>
              )}
              <CommandGroup heading="Pages">{navItems.map((n) => pageItem(n))}</CommandGroup>
              {shownPeople.length > 0 && (
                <CommandGroup heading="People">
                  {shownPeople.map((p) => (
                    <CommandItem key={p.id} value={`person:${p.name}`} keywords={[p.designation, p.code]} onSelect={() => go(`/directory?person=${p.id}`)}>
                      <UserRound />
                      <span className="truncate">{p.name}</span>
                      <CommandMeta>{p.designation}</CommandMeta>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {actions.length > 0 && <CommandGroup heading="Actions">{actions.map(actionItem)}</CommandGroup>}
              {/* Quick capture into My space (ME-05); never while viewing as someone. */}
              {!readOnly && timeZone && <PaletteCapture query={query} timeZone={timeZone} close={() => setOpen(false)} />}
              <CommandGroup heading="Appearance and account">
                <CommandItem value="pref:Light" keywords={["theme", "day"]} onSelect={() => { choose("light"); setOpen(false); }}>
                  <Sun /> Light
                </CommandItem>
                <CommandItem value="pref:Dark" keywords={["theme", "night", "dark mode"]} onSelect={() => { choose("dark"); setOpen(false); }}>
                  <Moon /> Dark
                </CommandItem>
                <CommandItem value="pref:Match my computer" keywords={["theme", "system", "auto"]} onSelect={() => { choose("system"); setOpen(false); }}>
                  <Monitor /> Match my computer
                </CommandItem>
                <CommandItem value="pref:High contrast" keywords={["contrast", "accessibility", "see better"]} onSelect={() => { setPref("contrast", contrastIsOn(prefs) ? "normal" : "more"); setOpen(false); }}>
                  <Contrast /> {contrastIsOn(prefs) ? "Turn off high contrast" : "Turn on high contrast"}
                </CommandItem>
                <CommandItem value="pref:Large text" keywords={["text size", "bigger", "font", "accessibility"]} onSelect={() => { setPref("textSize", prefs.textSize === "large" ? "default" : "large"); setOpen(false); }}>
                  <Type /> {prefs.textSize === "large" ? "Use default text size" : "Use large text"}
                </CommandItem>
                <CommandItem value="pref:Reduce motion" keywords={["animation", "motion", "accessibility"]} onSelect={() => { setPref("motion", prefs.motion === "reduce" ? "auto" : "reduce"); setOpen(false); }}>
                  <Clock3 /> {prefs.motion === "reduce" ? "Allow motion" : "Reduce motion"}
                </CommandItem>
                <CommandItem
                  value="pref:Keyboard shortcuts"
                  keywords={["keys", "help", "cheat sheet", "hotkeys"]}
                  onSelect={() => {
                    setOpen(false);
                    openShortcuts();
                  }}
                >
                  <Keyboard /> Show keyboard shortcuts
                  <CommandMeta>every key in one list</CommandMeta>
                  {keycaps(keys.byId.get("general.shortcuts"))}
                </CommandItem>
                <CommandItem value="pref:Sign out" keywords={["log out", "logout", "exit"]} onSelect={() => void signOut()}>
                  <LogOut /> Sign out
                  <CommandMeta>ends this session</CommandMeta>
                </CommandItem>
              </CommandGroup>
            </>
          )}
        </CommandList>
        <CommandFooter>
          <span className="min-w-0 truncate">{actorName ? `Actions run as ${actorName}` : "Actions run as you"}</span>
          <span className="ml-auto hidden items-center gap-3 fine:inline-flex" aria-hidden>
            <span className="inline-flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> move
            </span>
            <span className="inline-flex items-center gap-1">
              <Kbd>↵</Kbd> open
            </span>
            <span className="inline-flex items-center gap-1">
              <Kbd>esc</Kbd> close
            </span>
          </span>
        </CommandFooter>
      </Command>
    </CommandDialog>
  );
}
