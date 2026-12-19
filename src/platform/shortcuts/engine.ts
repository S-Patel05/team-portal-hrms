/**
 * The key engine (KEY-01, KEY-03): one keydown listener at the app frame turns key presses into
 * registry actions. Pure TypeScript (DOM types only) so it is unit-tested without React.
 *
 * - Never fires while typing in an input, textarea, select or rich-text editor, or inside a
 *   menu/listbox/tree (their own type-ahead), except actions marked `allowInInputs` whose keys
 *   hold Ctrl/⌘ (the command bar).
 * - Ignores IME composition (Urdu and other input methods) and auto-repeat (except list moves).
 * - The single-key switch turns off every letter/number/symbol shortcut, sequences included.
 * - Sequences ("G then T") wait 1,500 ms for the second key; after 400 ms a hint lists what can
 *   come next and then stays until a key or Esc.
 * - List actions only fire while focus is inside `[data-shortcut-scope="list"]`.
 * - A press is handled at most once; a handler can decline (return false) to let the key through.
 */
import { hasCommandModifier, isCharacterKeyBinding, isComposing, isModifierOnly, matchPress, NAVIGATION_KEYS, type Binding, type Platform, type Press } from "./keys";
import type { ShortcutScope } from "./registry";

export interface EngineEntry {
  id: string;
  scope: ShortcutScope;
  bindings: Binding[];
  allowInInputs?: boolean;
  allowInDialogs?: boolean;
  allowRepeat?: boolean;
}

export interface TriggerContext {
  event: KeyboardEvent;
  /** The focused `[data-shortcut-scope]` element (lists and tables), if any. */
  scopeElement: Element | null;
}

export interface PendingSequence {
  first: Press;
  options: { id: string; next: Press }[];
  /** True once the person has paused long enough to need the hint. */
  showHint: boolean;
}

export interface EngineOptions {
  platform: Platform;
  /** Run an action. Return false when it did not apply here (the key then passes through). */
  onTrigger: (id: string, ctx: TriggerContext) => boolean | void;
  /** Extra availability check (e.g. a page-local action with no page handler registered). */
  isActive?: (id: string) => boolean;
  onPendingChange?: (pending: PendingSequence | null) => void;
  timeoutMs?: number;
  hintDelayMs?: number;
}

export const SEQUENCE_TIMEOUT_MS = 1500;
export const SEQUENCE_HINT_DELAY_MS = 400;

const TEXT_INPUT_TYPES = new Set(["", "text", "search", "email", "url", "tel", "password", "number", "date", "datetime-local", "month", "time", "week"]);
const OWN_KEYS_ROLES = '[role="menu"],[role="menubar"],[role="listbox"],[role="tree"],[role="treegrid"],[role="combobox"],[role="textbox"],[role="searchbox"],[role="spinbutton"],[role="slider"]';

/** Is this element somewhere the person types (or a widget that uses letter keys itself)? */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as (Element & { isContentEditable?: boolean }) | null;
  if (!el || typeof (el as Element).closest !== "function") return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") return TEXT_INPUT_TYPES.has(((el as HTMLInputElement).type ?? "").toLowerCase());
  if (el.isContentEditable) return true;
  if (el.closest('[contenteditable]:not([contenteditable="false"])')) return true;
  return Boolean(el.closest(OWN_KEYS_ROLES));
}

export function isInDialog(target: EventTarget | null): boolean {
  const el = target as Element | null;
  return Boolean(el && typeof el.closest === "function" && el.closest('[role="dialog"],[role="alertdialog"],[aria-modal="true"]'));
}

export class ShortcutEngine {
  private entries: EngineEntry[] = [];
  private singleKey = true;
  private paused = 0;
  private pending: PendingSequence | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private hintTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private opts: EngineOptions) {}

  setOptions(patch: Partial<EngineOptions>) {
    this.opts = { ...this.opts, ...patch };
  }

  /** Replace the bindings (defaults + the person's overrides, filtered by permission). */
  setEntries(entries: EngineEntry[]) {
    // List-scoped actions first: the more specific place wins.
    this.entries = [...entries].sort((a, b) => (a.scope === b.scope ? 0 : a.scope === "list" ? -1 : 1));
    this.cancel();
  }

  setSingleKeyEnabled(on: boolean) {
    this.singleKey = on;
    if (!on) this.cancel();
  }

  /** Stop every shortcut (while recording a new one). Returns the resume function. */
  pause(): () => void {
    this.paused += 1;
    this.cancel();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.paused = Math.max(0, this.paused - 1);
    };
  }

  get isPaused() {
    return this.paused > 0;
  }

  get pendingSequence() {
    return this.pending;
  }

  /** Drop a half-typed sequence (and its hint). */
  cancel() {
    if (this.timer) clearTimeout(this.timer);
    if (this.hintTimer) clearTimeout(this.hintTimer);
    this.timer = this.hintTimer = null;
    if (this.pending) {
      this.pending = null;
      this.opts.onPendingChange?.(null);
    }
  }

  /** Finish a pending sequence by choosing an option directly (clicking the hint). */
  choose(id: string, event: KeyboardEvent | null = null) {
    this.cancel();
    this.opts.onTrigger(id, { event: event as KeyboardEvent, scopeElement: null });
  }

  dispose() {
    this.cancel();
    this.entries = [];
  }

  private eligible(entry: EngineEntry, binding: Binding, e: KeyboardEvent, ctx: { typing: boolean; inDialog: boolean; scope: string | null }) {
    if (ctx.typing && !(entry.allowInInputs && hasCommandModifier(binding[0]!))) return false;
    if (ctx.inDialog && !entry.allowInDialogs) return false;
    if (entry.scope === "list" && ctx.scope !== "list") return false;
    if (!this.singleKey && isCharacterKeyBinding(binding)) return false;
    if (e.repeat && !entry.allowRepeat) return false;
    if (this.opts.isActive && !this.opts.isActive(entry.id)) return false;
    return true;
  }

  private fire(id: string, e: KeyboardEvent, scopeElement: Element | null): boolean {
    const result = this.opts.onTrigger(id, { event: e, scopeElement });
    if (result === false) return false;
    e.preventDefault();
    return true;
  }

  private startPending(first: Press, options: PendingSequence["options"]) {
    this.cancel();
    this.pending = { first, options, showHint: false };
    this.opts.onPendingChange?.(this.pending);
    this.timer = setTimeout(() => this.cancel(), this.opts.timeoutMs ?? SEQUENCE_TIMEOUT_MS);
    this.hintTimer = setTimeout(() => {
      if (!this.pending) return;
      // Once the hint shows it stays until a key or Esc: no race against the clock.
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      this.pending = { ...this.pending, showHint: true };
      this.opts.onPendingChange?.(this.pending);
    }, this.opts.hintDelayMs ?? SEQUENCE_HINT_DELAY_MS);
  }

  /** Handle one keydown. Returns true when it ran an action or started/consumed a sequence. */
  handleKeyDown(e: KeyboardEvent): boolean {
    if (this.paused > 0 || e.defaultPrevented) return false;
    if (isComposing(e) || isModifierOnly(e)) return false;
    const { platform } = this.opts;
    const target = e.target as Element | null;
    const typing = isTypingTarget(target);
    const inDialog = isInDialog(target);
    const scopeElement = target && typeof target.closest === "function" ? target.closest("[data-shortcut-scope]") : null;
    const scope = scopeElement?.getAttribute("data-shortcut-scope") ?? null;

    if (this.pending) {
      const p = this.pending;
      this.cancel();
      if (e.key === "Escape" || e.key === "Esc") {
        e.preventDefault();
        return true;
      }
      if (typing) return false;
      for (const opt of p.options) {
        if (matchPress(e, opt.next, platform) && this.fire(opt.id, e, scopeElement)) return true;
      }
      // Any other plain key ends the sequence and does nothing else (no surprise second
      // action); a Ctrl/⌘ combination (the command bar) still works. Tab, arrows, Enter, Space
      // and the like also end it but keep doing their usual job, so a keyboard user who pressed
      // G by accident still moves focus with Tab.
      const navigation = NAVIGATION_KEYS.has(e.key === " " ? "Space" : e.key);
      if (!navigation && !(e.ctrlKey || e.metaKey || e.altKey)) {
        e.preventDefault();
        return true;
      }
    }

    const ctx = { typing, inDialog, scope };
    for (const entry of this.entries) {
      for (const b of entry.bindings) {
        if (b.length !== 1 || !this.eligible(entry, b, e, ctx)) continue;
        if (matchPress(e, b[0]!, platform) && this.fire(entry.id, e, scopeElement)) return true;
      }
    }

    let first: Press | null = null;
    const options: PendingSequence["options"] = [];
    for (const entry of this.entries) {
      for (const b of entry.bindings) {
        if (b.length !== 2 || !this.eligible(entry, b, e, ctx)) continue;
        if (matchPress(e, b[0]!, platform)) {
          first ??= b[0]!;
          options.push({ id: entry.id, next: b[1]! });
        }
      }
    }
    if (first && options.length) {
      e.preventDefault();
      this.startPending(first, options);
      return true;
    }
    return false;
  }
}
