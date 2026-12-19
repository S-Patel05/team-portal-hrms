"use client";

import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { Download, Keyboard, RotateCcw, Search, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { Section } from "@/components/shell/section";
import { ShortcutKeys } from "@/components/shell/shortcut-keys";
import { cn } from "@/lib/utils";
import { checkBinding, type CheckAction } from "@/platform/shortcuts/conflicts";
import { eventToPress, formatBinding, isCharacterKeyBinding, parseBinding, pressKey, spokenBinding, type Binding, type Press } from "@/platform/shortcuts/keys";
import { effectiveBindings, overrideClashes, parseShortcutsFile, toShortcutsFile, type ShortcutOverrides } from "@/platform/shortcuts/overrides";
import { SHORTCUT_GROUPS, type ShortcutAction } from "@/platform/shortcuts/registry";
import { usePlatform, useShortcuts } from "@/platform/shortcuts/context";
import { ShortcutRecorder } from "./shortcut-recorder";

/**
 * Settings → Keyboard shortcuts (KEY-02, KEY-03, KEY-05). Two plain-language switches, search
 * by name or by pressing keys, every action the person can use grouped like the sheet, a
 * recorder per row, Reset per row and Reset all, and export/import of the person's changes.
 * Only the person's own shortcuts; nobody else can see them.
 */
export function ShortcutSettings({ showDefaultsLink }: { showDefaultsLink: boolean }) {
  const ctx = useShortcuts();
  const [query, setQuery] = useState("");
  const [keyQuery, setKeyQuery] = useState<Press | null>(null);
  const [listening, setListening] = useState(false);
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [editing, setEditing] = useState<{ action: ShortcutAction; index: number | null } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [pendingImport, setPendingImport] = useState<{ overrides: ShortcutOverrides; singleKey?: boolean; hints?: boolean; skipped: number; count: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const resumeRef = useRef<(() => void) | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const changedIds = useMemo(() => new Set(Object.keys(ctx.prefs.overrides).filter((id) => ctx.actions.some((a) => a.id === id))), [ctx.prefs.overrides, ctx.actions]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = ctx.actions.filter((a) => {
      const b = ctx.bindings.get(a.id) ?? [];
      if (onlyChanged && !changedIds.has(a.id)) return false;
      if (keyQuery) return b.some((x) => x.some((p) => pressKey(p, ctx.platform) === pressKey(keyQuery, ctx.platform)));
      if (!q) return true;
      return (
        a.label.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q) ||
        (a.description ?? "").toLowerCase().includes(q) ||
        (a.keywords ?? []).some((k) => k.toLowerCase().includes(q)) ||
        b.some((x) => formatBinding(x, ctx.platform).toLowerCase().includes(q))
      );
    });
    return SHORTCUT_GROUPS.map((g) => ({ title: g, rows: rows.filter((a) => a.group === g) })).filter((g) => g.rows.length);
  }, [ctx.actions, ctx.bindings, ctx.platform, query, keyQuery, onlyChanged, changedIds]);

  const switchTo = async (patch: { singleKey?: boolean; hints?: boolean }) => {
    const r = await ctx.setSwitches(patch);
    if (!r.ok) toast.error(r.message ?? "Couldn’t save.");
    else if (patch.singleKey !== undefined) toast.success(patch.singleKey ? "Single-key shortcuts are on." : "Single-key shortcuts are off. Ctrl and ⌘ shortcuts still work.");
  };

  const resetOne = async (a: ShortcutAction) => {
    // Putting the defaults back can clash with keys the person gave to another action.
    const defaults = effectiveBindings({}, ctx.platform, [a]).get(a.id) ?? [];
    const others: CheckAction[] = ctx.actions.map((x) => ({ id: x.id, label: x.label, scope: x.scope, bindings: ctx.bindings.get(x.id) ?? [] }));
    const clash = defaults.map((d) => checkBinding(d, { id: a.id, scope: a.scope }, others, { platform: ctx.platform, singleKeyEnabled: true })).find((c) => c.clashesWith.length);
    if (clash) {
      const names = clash.clashesWith.map((id) => `“${ctx.actions.find((x) => x.id === id)?.label ?? id}”`).join(" and ");
      toast.error(`The usual keys for “${a.label}” are now used by ${names}. Change that one first, or record new keys here.`);
      return;
    }
    const r = await ctx.saveBinding(a.id, null);
    if (!r.ok) toast.error(r.message ?? "Couldn’t reset.");
    else toast.success(`${a.label}: back to the usual keys.`);
  };

  const startKeySearch = () => {
    setListening(true);
    setQuery("");
    resumeRef.current = ctx.pause();
  };
  const stopKeySearch = () => {
    setListening(false);
    resumeRef.current?.();
    resumeRef.current = null;
  };
  const onKeySearch = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!listening) return;
    if (e.key === "Tab") return;
    e.preventDefault();
    if (e.key === "Escape") return stopKeySearch();
    const p = eventToPress(e.nativeEvent, ctx.platform);
    if (!p) return;
    setKeyQuery(p);
    stopKeySearch();
  };

  const exportFile = () => {
    const blob = new Blob([JSON.stringify(toShortcutsFile(ctx.prefs), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "portal-keyboard-shortcuts.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const onFile = async (f: File | undefined) => {
    if (fileRef.current) fileRef.current.value = "";
    if (!f) return;
    if (f.size > 100_000) return void toast.error("That file is too large to be a shortcuts file.");
    const parsed = parseShortcutsFile(await f.text());
    if (!parsed.ok) return void toast.error(parsed.error);
    // Drop entries that would clash with each other or with keys the person keeps.
    const merged = effectiveBindings(parsed.file.overrides, ctx.platform);
    const kept: ShortcutOverrides = {};
    let skipped = parsed.skipped;
    const accepted: CheckAction[] = ctx.actions.map((a) => ({ id: a.id, label: a.label, scope: a.scope, bindings: parsed.file.overrides[a.id] ? [] : (merged.get(a.id) ?? []) }));
    for (const [id, list] of Object.entries(parsed.file.overrides)) {
      const a = ctx.actions.find((x) => x.id === id);
      if (!a) {
        kept[id] = list; // not usable by this person, but kept so the file round-trips
        continue;
      }
      const ok: string[] = [];
      const row = accepted.find((x) => x.id === id)!;
      for (const s of list) {
        const b = parseBinding(s)!;
        const c = checkBinding(b, { id, scope: a.scope }, accepted, { platform: ctx.platform, singleKeyEnabled: true });
        if (c.allowed && c.clashesWith.length === 0) {
          ok.push(s);
          row.bindings = [...row.bindings, b];
        } else skipped += 1;
      }
      if (ok.length > 0 || list.length === 0) kept[id] = ok; // nothing usable: keep the usual keys
    }
    // An action that fell back to its usual keys was counted as having none above, so those
    // keys may now clash with something accepted from the file. Leave the losing action with no
    // shortcut (never two actions on one key); the server refuses a clashing set anyway.
    for (let guard = 0; guard < ctx.actions.length; guard++) {
      const c = overrideClashes(kept, ctx.actions)[0];
      if (!c) break;
      const fellBack = (id: string) => !Object.prototype.hasOwnProperty.call(kept, id);
      const loser = fellBack(c.a) ? c.a : fellBack(c.b) ? c.b : c.b;
      kept[loser] = [];
      skipped += 1;
    }
    setPendingImport({ overrides: kept, singleKey: parsed.file.singleKey, hints: parsed.file.hints, skipped, count: Object.keys(kept).length });
  };

  return (
    <div className="grid gap-6">
      <p className="rounded-md border border-line bg-slab-2 px-4 py-3 text-body text-ink-muted">
        Shortcuts are a faster way to do things with the keyboard. Everything also works with the mouse or by tapping, so you never have to learn them. <span className="coarse:inline hidden">On a phone or tablet without a keyboard, shortcuts don’t apply.</span>
      </p>

      <Section title="Switches" index={1}>
        <div className="grid gap-4">
          <SwitchRow
            id="sw-single"
            title="Single-key shortcuts"
            help="Lets you press one key, or two keys one after the other (like G then T), to do things quickly. Turn this off if keys fire by accident or you use voice control. Shortcuts with Ctrl or ⌘ keep working."
            checked={ctx.prefs.singleKey}
            disabled={!ctx.canSave}
            onChange={(v) => void switchTo({ singleKey: v })}
          />
          <SwitchRow
            id="sw-hints"
            title="Show shortcut hints"
            help="Shows the keys next to commands in the command bar and in tooltips."
            checked={ctx.prefs.hints}
            disabled={!ctx.canSave}
            onChange={(v) => void switchTo({ hints: v })}
          />
        </div>
        {!ctx.canSave && <p className="mt-3 text-cell text-ink-muted">You are viewing as another person, so changes are turned off and their own shortcuts are not shown.</p>}
      </Section>

      <Section
        title="Your shortcuts"
        description="Change, add or remove keys. Changes follow you to every computer you sign in on."
        index={2}
        actions={
          changedIds.size > 0 && ctx.canSave ? (
            <Button variant="outline" size="sm" onClick={() => setConfirmReset(true)}>
              <RotateCcw data-icon="inline-start" />
              Reset all
            </Button>
          ) : null
        }
      >
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <label className="relative min-w-56 flex-1">
            <span className="sr-only">Search shortcuts by name</span>
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-subtle" />
            <Input
              data-shortcut-search
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setKeyQuery(null);
              }}
              placeholder="Search, e.g. leave, clock or G"
              className="pl-9"
            />
          </label>
          <Button
            variant={listening || keyQuery ? "secondary" : "outline"}
            onClick={() => (listening ? stopKeySearch() : startKeySearch())}
            onKeyDown={onKeySearch}
            onBlur={() => listening && stopKeySearch()}
            aria-pressed={listening}
          >
            <Keyboard data-icon="inline-start" />
            {listening ? "Press a key… (Esc to stop)" : "Search by pressing keys"}
          </Button>
          <Button variant={onlyChanged ? "secondary" : "ghost"} aria-pressed={onlyChanged} onClick={() => setOnlyChanged((v) => !v)}>
            Only changed {changedIds.size > 0 ? `(${changedIds.size})` : ""}
          </Button>
        </div>
        {keyQuery && (
          <p className="mb-3 flex items-center gap-2 text-cell text-ink-muted">
            Showing shortcuts that use <ShortcutKeys bindings={[[keyQuery]]} />
            <Button variant="ghost" size="xs" onClick={() => setKeyQuery(null)}>
              <X data-icon="inline-start" /> Clear
            </Button>
          </p>
        )}

        {groups.length === 0 && <p className="py-8 text-center text-body text-ink-muted">No shortcut matches. Try another word.</p>}

        <div className="grid gap-6">
          {groups.map((g) => (
            <section key={g.title} aria-labelledby={`grp-${g.title}`}>
              <h3 id={`grp-${g.title}`} className="mb-1 text-colhead text-ink">
                {g.title}
              </h3>
              <ul className="divide-y divide-line border-y border-line">
                {g.rows.map((a) => (
                  <ShortcutRow
                    key={a.id}
                    action={a}
                    bindings={ctx.bindings.get(a.id) ?? []}
                    changed={changedIds.has(a.id)}
                    singleKeyOff={!ctx.prefs.singleKey}
                    canSave={ctx.canSave}
                    onEdit={(index) => {
                      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                      setEditing({ action: a, index });
                    }}
                    onReset={() => void resetOne(a)}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Section>

      <Section title="Move your shortcuts" description="Save your changes to a file, or load a file you saved before." index={3}>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={exportFile}>
            <Download data-icon="inline-start" />
            Save to a file
          </Button>
          <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={!ctx.canSave}>
            <Upload data-icon="inline-start" />
            Load from a file
          </Button>
          <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => void onFile(e.target.files?.[0])} />
        </div>
        {showDefaultsLink && (
          <p className="mt-4 text-cell text-ink-muted">
            Admins:{" "}
            <Link href="/settings/shortcuts/defaults" className="rounded-xs font-medium text-signal-text underline-offset-[0.2em] fine:hover:underline">
              see the company’s default shortcut map →
            </Link>
          </p>
        )}
      </Section>

      {editing && (
        <ShortcutRecorder
          action={editing.action}
          editIndex={editing.index}
          open
          onOpenChange={(o) => !o && setEditing(null)}
          onCloseAutoFocus={(e) => {
            // The button that opened the recorder may be gone (a third key added, or one of two
            // removed changes the row's buttons): fall back to the same row, never to <body>.
            e.preventDefault();
            const opener = openerRef.current;
            openerRef.current = null;
            if (opener?.isConnected) return opener.focus();
            const row = document.querySelector<HTMLElement>(`[data-shortcut-row="${CSS.escape(editing.action.id)}"]`);
            (row?.querySelector<HTMLElement>("button:not([disabled])") ?? row)?.focus();
          }}
        />
      )}

      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title={`Reset ${changedIds.size} changed shortcut${changedIds.size === 1 ? "" : "s"}?`}
        description="Every shortcut goes back to the usual keys. Your switches stay as they are."
        confirmLabel="Reset all"
        onConfirm={async () => {
          const r = await ctx.resetAll();
          if (!r.ok) {
            toast.error(r.message ?? "Couldn’t reset.");
            return false;
          }
          toast.success("All shortcuts are back to the usual keys.");
        }}
      />

      <ConfirmDialog
        open={pendingImport !== null}
        onOpenChange={(o) => !o && setPendingImport(null)}
        title="Replace your shortcuts with this file?"
        description={
          pendingImport
            ? `${pendingImport.count} changed shortcut${pendingImport.count === 1 ? "" : "s"} will replace yours.${pendingImport.skipped ? ` ${pendingImport.skipped} key${pendingImport.skipped === 1 ? "" : "s"} in the file can’t be used here and will be skipped.` : ""}`
            : undefined
        }
        confirmLabel="Replace"
        onConfirm={async () => {
          if (!pendingImport) return;
          const r = await ctx.importPrefs({ overrides: pendingImport.overrides, singleKey: pendingImport.singleKey, hints: pendingImport.hints });
          if (!r.ok) {
            toast.error(r.message ?? "Couldn’t load that file.");
            return false;
          }
          toast.success("Shortcuts loaded from the file.");
          setPendingImport(null);
        }}
      />
    </div>
  );
}

function SwitchRow({ id, title, help, checked, disabled, onChange }: { id: string; title: string; help: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-6">
      <div className="min-w-0">
        <p id={`${id}-label`} className="text-ui font-semibold text-ink">
          {title}
        </p>
        <p id={`${id}-help`} className="max-w-[60ch] text-cell text-ink-muted">
          {help}
        </p>
      </div>
      <Switch aria-labelledby={`${id}-label`} aria-describedby={`${id}-help`} checked={checked} disabled={disabled} onCheckedChange={onChange} className="mt-1" />
    </div>
  );
}

function ShortcutRow({
  action,
  bindings,
  changed,
  singleKeyOff,
  canSave,
  onEdit,
  onReset,
}: {
  action: ShortcutAction;
  bindings: Binding[];
  changed: boolean;
  singleKeyOff: boolean;
  canSave: boolean;
  onEdit: (index: number | null) => void;
  onReset: () => void;
}) {
  const platform = usePlatform();
  const offNote = singleKeyOff && bindings.length > 0 && bindings.every(isCharacterKeyBinding);
  return (
    <li data-shortcut-row={action.id} tabIndex={-1} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 outline-none">
      <div className="min-w-0 flex-1 basis-60">
        <p className="flex flex-wrap items-center gap-2 text-body text-ink">
          {action.label}
          {changed && <Badge variant="info">Changed</Badge>}
        </p>
        {action.description && <p className="text-cell text-ink-muted">{action.description}</p>}
        {offNote && <p className="text-cell text-ink-muted">Off while single-key shortcuts are off.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {bindings.length === 0 ? (
          <span className="text-cell text-ink-subtle">No shortcut</span>
        ) : bindings.length === 1 || !canSave ? (
          <ShortcutKeys bindings={bindings} max={3} className={cn("text-cell", offNote && "opacity-60")} />
        ) : (
          bindings.map((b, i) => (
            <button
              key={i}
              type="button"
              onClick={() => onEdit(i)}
              className="kw-control inline-flex min-h-9 items-center rounded-sm border border-line px-2 fine:hover:bg-slab-2"
              aria-label={`Change ${action.label}: ${spokenBinding(b, platform)}`}
            >
              <ShortcutKeys bindings={[b]} className={cn("text-cell", offNote && "opacity-60")} />
            </button>
          ))
        )}
        {canSave && (
          <>
            {bindings.length <= 1 ? (
              <Button variant="outline" size="sm" onClick={() => onEdit(bindings.length === 1 ? 0 : null)} aria-label={`${bindings.length ? "Change" : "Add a shortcut for"} ${action.label}`}>
                {bindings.length ? "Change" : "Add"}
              </Button>
            ) : bindings.length < 3 ? (
              <Button variant="ghost" size="sm" onClick={() => onEdit(null)} aria-label={`Add another shortcut for ${action.label}`}>
                Add
              </Button>
            ) : null}
            {changed && (
              <Button variant="ghost" size="sm" onClick={onReset} aria-label={`Reset ${action.label} to the usual keys`}>
                Reset
              </Button>
            )}
          </>
        )}
      </div>
    </li>
  );
}
