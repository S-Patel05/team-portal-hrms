"use client";

/**
 * React access to the shortcut registry (KEY-01..04). The provider lives in the app frame
 * (src/components/shell/shortcuts-provider.tsx); pages and modules use these hooks:
 *
 *   const keys = useShortcutBindings("create.task");          // effective bindings, for keycaps
 *   useShortcutHandler("approvals.approve", () => …, canDecide); // a page-local action
 *
 * Outside the provider (tests, the sign-in page) the hooks return safe empty values.
 */
import { createContext, useContext, useEffect, useRef, useSyncExternalStore } from "react";
import { ariaKeyShortcuts, detectPlatform, isCharacterKeyBinding, type Binding, type Platform } from "./keys";
import type { ShortcutPrefs } from "./overrides";
import type { ShortcutAction } from "./registry";
import type { TriggerContext } from "./engine";

export type LocalHandler = (ctx: TriggerContext) => boolean | void;

export interface SaveResult {
  ok: boolean;
  message?: string;
}

export interface ShortcutsContextValue {
  platform: Platform;
  prefs: ShortcutPrefs;
  /** Actions this person can use, in registry order. */
  actions: ShortcutAction[];
  /** Effective bindings (override, else default) for every action. */
  bindings: ReadonlyMap<string, Binding[]>;
  /** Ids of actions run with a shortcut on this device (the sheet ticks them). */
  used: ReadonlySet<string>;
  /** False in read-only "view as" sessions. */
  canSave: boolean;
  /** Save an action's bindings (null = back to the default); `others` = new bindings of actions the keys were taken from. */
  saveBinding: (id: string, bindings: string[] | null, others?: Record<string, string[]>) => Promise<SaveResult>;
  resetAll: () => Promise<SaveResult>;
  setSwitches: (patch: { singleKey?: boolean; hints?: boolean }) => Promise<SaveResult>;
  importPrefs: (prefs: { overrides: Record<string, string[]>; singleKey?: boolean; hints?: boolean }) => Promise<SaveResult>;
  /** Pause every shortcut (while recording). Returns the resume function. */
  pause: () => () => void;
  /** Register a handler for a page-local action; returns the unregister function. */
  registerHandler: (id: string, handler: LocalHandler) => () => void;
  /** Does some page currently handle this local action? */
  hasHandler: (id: string) => boolean;
}

export const ShortcutsContext = createContext<ShortcutsContextValue | null>(null);

export function useShortcutsOptional() {
  return useContext(ShortcutsContext);
}

export function useShortcuts() {
  const ctx = useContext(ShortcutsContext);
  if (!ctx) throw new Error("useShortcuts must be used inside ShortcutsProvider");
  return ctx;
}

const EMPTY: Binding[] = [];

/** Effective bindings for one action (empty outside the provider, or when hints are off and `forHints`). */
export function useShortcutBindings(id: string, opts: { forHints?: boolean } = {}): Binding[] {
  const ctx = useContext(ShortcutsContext);
  if (!ctx) return EMPTY;
  if (opts.forHints && !ctx.prefs.hints) return EMPTY;
  if (!ctx.actions.some((a) => a.id === id)) return EMPTY;
  const list = ctx.bindings.get(id) ?? EMPTY;
  // A switched-off single key is not a hint worth showing.
  return opts.forHints && !ctx.prefs.singleKey ? list.filter((b) => !isCharacterKeyBinding(b)) : list;
}

/** Effective hint bindings of the "Go to" action for this page (empty when it has none). */
export function useHrefShortcut(href: string): Binding[] {
  const ctx = useContext(ShortcutsContext);
  const id = ctx?.actions.find((a) => a.handler.kind === "href" && a.handler.href === href)?.id ?? "";
  return useShortcutBindings(id, { forHints: true });
}

/** `aria-keyshortcuts` for an action's chord bindings (never sequences or single keys). */
export function useAriaKeyShortcuts(id: string): string | undefined {
  const ctx = useContext(ShortcutsContext);
  const list = useShortcutBindings(id);
  return ctx ? ariaKeyShortcuts(list, ctx.platform) : undefined;
}

/**
 * Handle a page-local action ("approvals.approve") while this component is mounted and
 * `enabled`. The newest registration wins. Return false from the handler to let the key through.
 */
export function useShortcutHandler(id: string, handler: LocalHandler, enabled = true) {
  const ctx = useContext(ShortcutsContext);
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  const register = ctx?.registerHandler;
  useEffect(() => {
    if (!register || !enabled) return;
    return register(id, (c) => ref.current(c));
  }, [register, id, enabled]);
}

/**
 * Listen for list actions ("list.next", "list.open"…) sent to this list's element. Put
 * `data-shortcut-scope="list"` on the element; call `event.preventDefault()` in the handler to
 * say "handled" (otherwise the key does its normal thing).
 */
export const LIST_SHORTCUT_EVENT = "kw:shortcut";
export interface ListShortcutDetail {
  id: string;
  target: EventTarget | null;
}

// ------------------------------------------------------------------ platform

const subscribeNoop = () => () => undefined;
const browserPlatform = () => detectPlatform(typeof navigator === "undefined" ? null : (navigator as Navigator & { userAgentData?: { platform?: string } }));

/**
 * "mac" or "other". The browser's own answer wins; on the server (and while hydrating) the
 * frame's guess from the request's User-Agent is used, so a Mac shows ⌘ from the first paint.
 */
export function usePlatform(serverGuess?: Platform): Platform {
  const ctx = useContext(ShortcutsContext);
  return useSyncExternalStore(subscribeNoop, browserPlatform, () => serverGuess ?? ctx?.platform ?? "other");
}
