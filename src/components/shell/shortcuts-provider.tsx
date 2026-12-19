"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useSidebar } from "@/components/ui/sidebar";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { useRealtime } from "@/platform/realtime/client";
import { ShortcutEngine, type PendingSequence, type TriggerContext } from "@/platform/shortcuts/engine";
import { pressCaps, type Platform } from "@/platform/shortcuts/keys";
import { effectiveBindings, type ShortcutPrefs } from "@/platform/shortcuts/overrides";
import { actionAllowed, LEADER_TITLES, SHORTCUT_ACTIONS, type ShortcutAction, type ShortcutCommand } from "@/platform/shortcuts/registry";
import { LIST_SHORTCUT_EVENT, ShortcutsContext, usePlatform, type LocalHandler, type SaveResult, type ShortcutsContextValue } from "@/platform/shortcuts/context";
import { getMyShortcutsAction, importMyShortcutsAction, resetMyShortcutsAction, saveMyShortcutAction, setMyShortcutSwitchesAction } from "@/modules/notifications-ui/shortcut-actions";
import type { ActionResult } from "@/platform/http/result";
import { usePalette } from "./palette-context";
import { usePaletteRunner } from "./palette-runner";
import { openShortcuts } from "./shortcuts-dialog";
import { useThemeChoice } from "./theme-preference";

/** Old, per-browser key (shared by everyone who signed in on that computer); removed on load. */
const LEGACY_USED_KEY = "kw.shortcuts.used";
/** The "used" ticks belong to one person, so a shared computer never shows someone else's. */
const usedKey = (employeeId: string) => `kw.shortcuts.used:${employeeId}`;

function readUsed(employeeId: string, readOnly: boolean): Set<string> {
  // Viewing as someone: show no ticks, and never read or write the admin's or the person's own.
  if (readOnly) return new Set();
  try {
    window.localStorage.removeItem(LEGACY_USED_KEY);
    const raw = window.localStorage.getItem(usedKey(employeeId));
    return new Set(raw ? (JSON.parse(raw) as string[]).filter((s) => typeof s === "string").slice(0, 200) : []);
  } catch {
    return new Set();
  }
}

function visible(el: HTMLElement) {
  return el.getClientRects().length > 0 && !el.closest("[hidden],[inert]");
}

/**
 * Keyboard shortcuts for the signed-in app (KEY-01..05): one key engine for the whole frame,
 * the person's own bindings (synced across their devices), the "Go to…" hint after G, C or S,
 * and the commands the registry points at. Must sit inside PaletteProvider, SidebarProvider and
 * ThemePreferenceProvider.
 */
export function ShortcutsProvider({
  initialPrefs,
  initialPlatform = "other",
  permissions,
  readOnly,
  employeeId,
  children,
}: {
  initialPrefs: ShortcutPrefs;
  /** Guessed from the request (User-Agent) so the first paint shows the right keys. */
  initialPlatform?: Platform;
  permissions: string[];
  readOnly: boolean;
  employeeId: string;
  children: ReactNode;
}) {
  const platform = usePlatform(initialPlatform);
  const router = useRouter();
  const { open: paletteOpen, setOpen: setPaletteOpen } = usePalette();
  const { theme, choose } = useThemeChoice();
  const { resolvedTheme } = useTheme();
  const { toggleSidebar } = useSidebar();
  const { run: runPalette } = usePaletteRunner();

  const [prefs, setPrefs] = useState<ShortcutPrefs>(initialPrefs);
  // "Used" ticks only render inside the shortcuts sheet (client-only, closed at first paint).
  const [used, setUsed] = useState<Set<string>>(() => (typeof window === "undefined" ? new Set() : readUsed(employeeId, readOnly)));
  const [pending, setPending] = useState<PendingSequence | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const handlers = useRef(new Map<string, LocalHandler[]>());
  const [handlerVersion, setHandlerVersion] = useState(0);

  const perms = useMemo(() => new Set(permissions), [permissions]);
  const actions = useMemo(() => SHORTCUT_ACTIONS.filter((a) => actionAllowed(a, perms, readOnly)), [perms, readOnly]);
  const byId = useMemo(() => new Map(actions.map((a) => [a.id, a])), [actions]);
  const bindings = useMemo(() => effectiveBindings(prefs.overrides, platform), [prefs.overrides, platform]);

  // Live values for the engine callbacks (created once).
  const live = useRef({ byId, paletteOpen, theme, resolvedTheme });
  useEffect(() => {
    live.current = { byId, paletteOpen, theme, resolvedTheme };
  });

  const markUsed = useCallback(
    (id: string) => {
      if (readOnly) return;
      setUsed((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev).add(id);
        try {
          window.localStorage.setItem(usedKey(employeeId), JSON.stringify([...next]));
        } catch {
          /* private mode: the ticks just don't persist */
        }
        return next;
      });
    },
    [employeeId, readOnly],
  );

  const runCommand = useCallback(
    (command: ShortcutCommand) => {
      switch (command) {
        case "palette":
          setPaletteOpen(!live.current.paletteOpen);
          return;
        case "shortcuts":
          openShortcuts();
          return;
        case "search": {
          const el = [...document.querySelectorAll<HTMLElement>("[data-shortcut-search]")].find(visible);
          if (el) {
            el.focus();
            if (el instanceof HTMLInputElement) el.select();
          } else setPaletteOpen(true);
          return;
        }
        case "theme": {
          const { theme: t, resolvedTheme: r } = live.current;
          const next = (t === "system" ? r : t) === "dark" ? "light" : "dark";
          choose(next);
          setAnnouncement(next === "dark" ? "Dark theme on" : "Light theme on");
          return;
        }
        case "sidebar":
          toggleSidebar();
          return;
      }
    },
    [choose, setPaletteOpen, toggleSidebar],
  );

  const trigger = useCallback(
    (id: string, ctx: TriggerContext): boolean => {
      const a: ShortcutAction | undefined = live.current.byId.get(id);
      if (!a) return false;
      const h = a.handler;
      let handled = true;
      if (h.kind === "command") runCommand(h.command);
      else if (h.kind === "href") router.push(h.href);
      else if (h.kind === "palette") {
        // The module actions load with the command bar chunk, not with every page.
        void import("@/modules/palette-registry").then(({ modulePaletteActions }) => {
          const pa = modulePaletteActions.find((p) => p.id === h.paletteId);
          if (pa) runPalette(pa);
        });
      } else if (h.kind === "scoped") {
        if (!ctx.scopeElement) return false;
        const ev = new CustomEvent(LIST_SHORTCUT_EVENT, { detail: { id, target: ctx.event?.target ?? null }, cancelable: true });
        ctx.scopeElement.dispatchEvent(ev);
        handled = ev.defaultPrevented;
      } else {
        const list = handlers.current.get(id);
        const fn = list?.[list.length - 1];
        handled = fn ? fn(ctx) !== false : false;
      }
      if (handled) markUsed(id);
      return handled;
    },
    [markUsed, router, runCommand, runPalette],
  );

  // One engine for the life of the frame; its options and bindings are refreshed below.
  const [engine] = useState(
    () =>
      new ShortcutEngine({
        platform,
        onTrigger: () => undefined,
        onPendingChange: (p) => setPending(p ? { ...p } : null),
      }),
  );

  useEffect(() => {
    engine.setOptions({
      platform,
      onTrigger: trigger,
      isActive: (id) => {
        const a = live.current.byId.get(id);
        return Boolean(a) && (a!.handler.kind !== "local" || (handlers.current.get(id)?.length ?? 0) > 0);
      },
    });
  }, [engine, platform, trigger]);

  useEffect(() => {
    engine.setEntries(actions.map((a) => ({ id: a.id, scope: a.scope, bindings: bindings.get(a.id) ?? [], allowInInputs: a.allowInInputs, allowInDialogs: a.allowInDialogs, allowRepeat: a.allowRepeat })));
  }, [engine, actions, bindings]);

  useEffect(() => engine.setSingleKeyEnabled(prefs.singleKey), [engine, prefs.singleKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => void engine.handleKeyDown(e);
    const cancel = () => engine.cancel();
    const onPointer = (e: PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest("[data-shortcut-hint]"))) engine.cancel();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("blur", cancel);
      engine.cancel();
    };
  }, [engine]);

  // Follow the person's changes from their other tabs and devices.
  const refetch = useCallback(async () => {
    const r = await getMyShortcutsAction({});
    if (r.ok) setPrefs(r.data);
  }, []);
  useRealtime(
    (e) => e.channel === `employee:${employeeId}` && e.data.type === "shortcuts.changed",
    () => void refetch(),
  );
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refetch();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refetch]);

  const apply = useCallback(async (p: Promise<ActionResult<ShortcutPrefs>>): Promise<SaveResult> => {
    try {
      const r = await p;
      if (!r.ok) return { ok: false, message: r.error.message };
      setPrefs(r.data);
      return { ok: true };
    } catch {
      return { ok: false, message: "Couldn’t save. Check your connection and try again." };
    }
  }, []);

  const registerHandler = useCallback((id: string, handler: LocalHandler) => {
    const list = handlers.current.get(id) ?? [];
    handlers.current.set(id, [...list, handler]);
    setHandlerVersion((v) => v + 1);
    return () => {
      const cur = handlers.current.get(id) ?? [];
      handlers.current.set(
        id,
        cur.filter((h) => h !== handler),
      );
      setHandlerVersion((v) => v + 1);
    };
  }, []);

  const value = useMemo<ShortcutsContextValue>(
    () => ({
      platform,
      prefs,
      actions,
      bindings,
      used,
      canSave: !readOnly,
      saveBinding: (id, b, others) => apply(saveMyShortcutAction({ actionId: id, bindings: b, others })),
      resetAll: () => apply(resetMyShortcutsAction({})),
      setSwitches: (patch) => apply(setMyShortcutSwitchesAction(patch)),
      importPrefs: (p) => apply(importMyShortcutsAction(p)),
      pause: () => engine.pause(),
      registerHandler,
      // handlerVersion keeps this fresh for the sheet's "On this page" list.
      hasHandler: (id) => handlerVersion >= 0 && (handlers.current.get(id)?.length ?? 0) > 0,
    }),
    [platform, prefs, actions, bindings, used, readOnly, apply, engine, registerHandler, handlerVersion],
  );

  return (
    <ShortcutsContext.Provider value={value}>
      {children}
      {pending?.showHint && <LeaderHint pending={pending} byId={byId} onChoose={(id) => engine.choose(id)} onCancel={() => engine.cancel()} />}
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </ShortcutsContext.Provider>
  );
}

/**
 * The "which key next?" hint (research §2.2): after G, C or S and a short pause, list the
 * letters that can follow, so nobody has to memorise them. Stays until a key, a click or Esc.
 */
function LeaderHint({ pending, byId, onChoose, onCancel }: { pending: PendingSequence; byId: Map<string, ShortcutAction>; onChoose: (id: string) => void; onCancel: () => void }) {
  const platform = usePlatform();
  const first = pressCaps(pending.first, platform).join(platform === "mac" ? "" : "+");
  const title = (pending.first.mods.length === 0 && LEADER_TITLES[pending.first.key]) || `After ${first}`;
  const options = [...pending.options].sort((a, b) => a.next.key.localeCompare(b.next.key));
  return (
    <div
      data-shortcut-hint
      role="region"
      aria-live="polite"
      aria-label={`${title}: press a key`}
      className="fixed inset-x-0 bottom-[calc(var(--phonebar-h,0px)+env(safe-area-inset-bottom)+1rem)] z-50 mx-auto w-[min(26rem,calc(100vw-2rem))] rounded-lg bg-popover p-3 text-ink shadow-lift ring-1 ring-line"
    >
      <p className="flex items-center gap-2 px-1 pb-2 text-ui font-semibold">
        <Kbd>{first}</Kbd>
        <span>{title} · then press</span>
      </p>
      <ul className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
        {options.map((o) => (
          <li key={o.id}>
            <button
              type="button"
              // Keep focus where it was: the person is mid-way through a key sequence.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onChoose(o.id)}
              className={cn("kw-control flex min-h-9 w-full items-center gap-2.5 rounded-sm px-2 text-left text-cell text-ink fine:hover:bg-wash-2")}
            >
              <Kbd>{pressCaps(o.next, platform).join(platform === "mac" ? "" : "+")}</Kbd>
              <span className="min-w-0 truncate">{byId.get(o.id)?.label ?? o.id}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="flex items-center justify-between gap-2 px-1 pt-2 text-2xs text-ink-muted">
        <span>
          <Kbd>Esc</Kbd> cancel
        </span>
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={onCancel} className="rounded-xs underline-offset-[0.2em] fine:hover:underline">
          Close
        </button>
      </p>
    </div>
  );
}
