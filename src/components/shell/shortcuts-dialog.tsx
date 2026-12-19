"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check, Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { formatBinding, isCharacterKeyBinding, parseBinding, type Binding } from "@/platform/shortcuts/keys";
import { BUILT_IN_KEYS, SHORTCUT_GROUPS, type ShortcutAction } from "@/platform/shortcuts/registry";
import { useShortcutsOptional } from "@/platform/shortcuts/context";
import { ShortcutKeys } from "./shortcut-keys";

/** Fire from anywhere (e.g. the account menu) to open the shortcuts sheet. */
export const OPEN_SHORTCUTS_EVENT = "kw:open-shortcuts";
export function openShortcuts() {
  window.dispatchEvent(new Event(OPEN_SHORTCUTS_EVENT));
}

function onThisPage(a: ShortcutAction, pathname: string, hasHandler: (id: string) => boolean, hasList: boolean) {
  if (a.handler.kind === "local") return hasHandler(a.id);
  if (a.pages?.some((p) => pathname === p || pathname.startsWith(p + "/"))) return true;
  return a.scope === "list" && hasList && !a.pages;
}

/**
 * The "?" shortcuts sheet (KEY-01, KEY-03): searchable; this page's keys first; shortcuts the
 * person has already used are ticked; the Single-key switch and a link to change shortcuts sit
 * right here. Opens with ? (or Ctrl+/ / ⌘/), from the account menu or the command bar.
 */
export function ShortcutsDialog() {
  const ctx = useShortcutsOptional();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hasList, setHasList] = useState(false);

  useEffect(() => {
    const onOpen = () => {
      setHasList(Boolean(document.querySelector('[data-shortcut-scope="list"]')));
      setOpen(true);
    };
    window.addEventListener(OPEN_SHORTCUTS_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_SHORTCUTS_EVENT, onOpen);
  }, []);

  const sections = useMemo(() => {
    if (!ctx) return [];
    const q = query.trim().toLowerCase();
    const match = (a: ShortcutAction, b: Binding[]) =>
      !q ||
      a.label.toLowerCase().includes(q) ||
      a.group.toLowerCase().includes(q) ||
      (a.keywords ?? []).some((k) => k.toLowerCase().includes(q)) ||
      b.some((x) => formatBinding(x, ctx.platform).toLowerCase().includes(q));
    const rows = ctx.actions
      .filter((a) => a.handler.kind !== "local" || ctx.hasHandler(a.id))
      .map((a) => ({ a, b: ctx.bindings.get(a.id) ?? [] }))
      .filter(({ a, b }) => (b.length > 0 || q) && match(a, b));
    const here = rows.filter(({ a }) => onThisPage(a, pathname, ctx.hasHandler, hasList));
    const hereIds = new Set(here.map(({ a }) => a.id));
    const out: { title: string; rows: typeof rows }[] = [];
    if (here.length) out.push({ title: "On this page", rows: here });
    for (const g of SHORTCUT_GROUPS) {
      const list = rows.filter(({ a }) => a.group === g && !hereIds.has(a.id));
      if (list.length) out.push({ title: g, rows: list });
    }
    return out;
  }, [ctx, query, pathname, hasList]);

  const toggleSingleKey = async (on: boolean) => {
    if (!ctx) return;
    const r = await ctx.setSwitches({ singleKey: on });
    if (!r.ok) toast.error(r.message ?? "Couldn’t save.");
  };

  const builtIn = BUILT_IN_KEYS.map((g) => ({ ...g, rows: g.rows.filter((r) => !query.trim() || r.label.toLowerCase().includes(query.trim().toLowerCase())) })).filter((g) => g.rows.length);

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQuery("");
      }}
    >
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>A faster way to do things. Everything here also works with the mouse. Shortcuts don’t work while you are typing in a box.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <label className="relative block">
            <span className="sr-only">Search shortcuts</span>
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-subtle" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search, e.g. leave or clock"
              className="kw-control h-10 w-full rounded-sm border border-line bg-slab pr-3 pl-9 text-ui text-ink placeholder:text-ink-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
          </label>

          {ctx && (
            <div className="flex items-start justify-between gap-4 rounded-md border border-line bg-slab-2 px-3 py-2.5">
              <div className="min-w-0">
                <p id="sheet-single-key" className="text-ui font-semibold text-ink">
                  Single-key shortcuts
                </p>
                <p className="text-cell text-ink-muted">One key, or two keys one after the other (like G then T). Turn off if keys fire by accident or you use voice control.</p>
              </div>
              <Switch aria-labelledby="sheet-single-key" checked={ctx.prefs.singleKey} disabled={!ctx.canSave} onCheckedChange={(v) => void toggleSingleKey(v)} className="mt-1" />
            </div>
          )}
        </div>

        {sections.length === 0 && builtIn.length === 0 && <p className="py-6 text-center text-body text-ink-muted">No shortcut matches “{query}”.</p>}

        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {sections.map((s) => (
            <section key={s.title} aria-labelledby={`kbd-${s.title}`} className={s.title === "On this page" ? "sm:col-span-2" : undefined}>
              <h3 id={`kbd-${s.title}`} className="mb-1.5 text-colhead text-ink">
                {s.title}
              </h3>
              <ul className="space-y-1">
                {s.rows.map(({ a, b }) => {
                  const off = ctx && !ctx.prefs.singleKey && b.length > 0 && b.every(isCharacterKeyBinding);
                  const usedIt = ctx?.used.has(a.id);
                  return (
                    <li key={a.id} className="flex min-h-8 items-center justify-between gap-3 text-cell">
                      <span className="flex min-w-0 items-center gap-1.5 text-ink-muted">
                        {usedIt ? <Check aria-label="You have used this" className="size-3.5 shrink-0 text-ok" /> : <span aria-hidden className="size-3.5 shrink-0" />}
                        <span className={off ? "text-ink-subtle" : "text-ink"}>{a.label}</span>
                      </span>
                      {b.length ? (
                        <span className="flex shrink-0 items-center gap-2">
                          {off && <span className="text-2xs text-ink-subtle">off</span>}
                          <ShortcutKeys bindings={b} className={off ? "opacity-60" : undefined} />
                        </span>
                      ) : (
                        <span className="text-2xs text-ink-subtle">No shortcut</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {builtIn.map((g) => (
            <section key={g.area} aria-labelledby={`kbd-fixed-${g.area}`}>
              <h3 id={`kbd-fixed-${g.area}`} className="mb-1.5 text-colhead text-ink">
                {g.area} <span className="font-normal text-ink-muted">· built in</span>
              </h3>
              <ul className="space-y-1">
                {g.rows.map((r) => (
                  <li key={r.label} className="flex min-h-8 items-center justify-between gap-3 text-cell">
                    <span className="flex items-center gap-1.5 text-ink">
                      <span aria-hidden className="size-3.5 shrink-0" />
                      {r.label}
                    </span>
                    <ShortcutKeys bindings={r.bindings.map((k) => parseBinding(k)!)} className="shrink-0" />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        {ctx && (
          <p className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-cell text-ink-muted">
            <span>Want different keys?</span>
            <Link href="/settings/shortcuts" onClick={() => setOpen(false)} className="rounded-xs font-medium text-signal-text underline-offset-[0.2em] fine:hover:underline">
              Change keyboard shortcuts →
            </Link>
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
