"use client";

import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { ChevronRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UserAvatar } from "@/components/shell/user-avatar";
import { cn } from "@/lib/utils";
import { isCharacterKeyBinding, matchPress } from "@/platform/shortcuts/keys";
import { useShortcutsOptional } from "@/platform/shortcuts/context";
import { pathTo, type OrgNode } from "../org-tree";
import { LocalTime } from "./time-and-presence";

function collectIds(nodes: OrgNode[], depthLimit: number, out = new Set<string>()) {
  for (const n of nodes) {
    if (n.children.length && n.depth < depthLimit) out.add(n.id);
    collectIds(n.children, depthLimit, out);
  }
  return out;
}

function flatten(nodes: OrgNode[], out: OrgNode[] = []) {
  for (const n of nodes) {
    out.push(n);
    flatten(n.children, out);
  }
  return out;
}

/**
 * Org chart (DIRECTION.md §11.4): a drawn tree of 32px avatar rows joined by 1px Line-strong
 * 90° lines (CSS, no runtime SVG), collapsible, the signed-in person outlined in Ink, nothing
 * orange. Accessible tree: arrows move, Right/Left open and close, Enter opens the profile.
 */
export function OrgChartView({ roots, initialIso, viewerId }: { roots: OrgNode[]; initialIso: string; viewerId: string }) {
  const all = useMemo(() => flatten(roots), [roots]);
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const s = collectIds(roots, 2);
    for (const id of pathTo(roots, viewerId)) s.add(id);
    return s;
  });
  const [q, setQ] = useState("");
  const [focusId, setFocusId] = useState<string | null>(roots[0]?.id ?? null);
  const refs = useRef(new Map<string, HTMLDivElement>());
  const searchRef = useRef<HTMLInputElement>(null);
  // The tree keeps its own keys (the shortcut engine stays out of it), so it honours the
  // person's "Search this page" keys itself; "/" only without the app frame.
  const shortcuts = useShortcutsOptional();
  const isSearchKey = (e: KeyboardEvent) => {
    if (!shortcuts) return e.key === "/";
    const bindings = (shortcuts.bindings.get("general.search") ?? []).filter((b) => b.length === 1 && (shortcuts.prefs.singleKey || !isCharacterKeyBinding(b)));
    return bindings.some((b) => matchPress(e.nativeEvent, b[0]!, shortcuts.platform));
  };

  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return new Set<string>();
    return new Set(all.filter((n) => [n.name, n.designation, n.department, n.primaryTeam ?? ""].some((s) => s.toLowerCase().includes(needle))).map((n) => n.id));
  }, [all, q]);

  const reveal = (value: string) => {
    setQ(value);
    const needle = value.trim().toLowerCase();
    if (!needle) return;
    const next = new Set(expanded);
    for (const n of all) {
      if ([n.name, n.designation, n.department, n.primaryTeam ?? ""].some((s) => s.toLowerCase().includes(needle))) {
        for (const id of pathTo(roots, n.id).slice(0, -1)) next.add(id);
      }
    }
    setExpanded(next);
  };

  const visible = useMemo(() => {
    const out: OrgNode[] = [];
    const walk = (ns: OrgNode[]) => {
      for (const n of ns) {
        out.push(n);
        if (expanded.has(n.id)) walk(n.children);
      }
    };
    walk(roots);
    return out;
  }, [roots, expanded]);

  const toggle = (id: string, open?: boolean) =>
    setExpanded((prev) => {
      const s = new Set(prev);
      if (open ?? !s.has(id)) s.add(id);
      else s.delete(id);
      return s;
    });

  const move = (id: string) => {
    setFocusId(id);
    refs.current.get(id)?.focus();
  };

  const onKey = (e: KeyboardEvent, n: OrgNode) => {
    const i = visible.findIndex((v) => v.id === n.id);
    if (e.key === "ArrowDown" && visible[i + 1]) move(visible[i + 1].id);
    else if (e.key === "ArrowUp" && visible[i - 1]) move(visible[i - 1].id);
    else if (e.key === "ArrowRight" && n.children.length) {
      if (!expanded.has(n.id)) toggle(n.id, true);
      else move(n.children[0].id);
    } else if (e.key === "ArrowLeft") {
      if (expanded.has(n.id) && n.children.length) toggle(n.id, false);
      else if (n.managerId) move(n.managerId);
    } else if (e.key === "Home" && visible[0]) move(visible[0].id);
    else if (e.key === "End" && visible.length) move(visible[visible.length - 1].id);
    else if (isSearchKey(e)) {
      searchRef.current?.focus();
    } else return;
    e.preventDefault();
  };

  const renderNode = (n: OrgNode, posinset: number, setsize: number) => {
    const open = expanded.has(n.id);
    const hit = matches.has(n.id);
    const you = n.id === viewerId;
    return (
      <li key={n.id} role="none" className="org-node relative">
        <div
          ref={(el) => {
            if (el) refs.current.set(n.id, el);
            else refs.current.delete(n.id);
          }}
          role="treeitem"
          aria-level={n.depth + 1}
          aria-posinset={posinset}
          aria-setsize={setsize}
          aria-expanded={n.children.length ? open : undefined}
          aria-selected={focusId === n.id}
          aria-current={you ? "true" : undefined}
          tabIndex={focusId === n.id ? 0 : -1}
          onFocus={() => setFocusId(n.id)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              (e.currentTarget.querySelector("a") as HTMLAnchorElement | null)?.click();
              return;
            }
            onKey(e, n);
          }}
          className={cn(
            "relative flex min-h-14 items-center gap-2.5 rounded-[var(--r-tile)] py-1.5 pr-3 outline-none transition-[background-color] duration-(--dur-hover) ease-out fine:hover:bg-raised",
            "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
            hit && "bg-action-tint",
            you && !hit && "bg-raised ring-1 ring-line-strong ring-inset",
          )}
        >
          {n.children.length ? (
            <button
              type="button"
              tabIndex={-1}
              onClick={() => toggle(n.id)}
              aria-label={open ? `Collapse ${n.name}’s team` : `Expand ${n.name}’s team`}
              className="grid size-8 shrink-0 place-items-center rounded-[8px] text-ink-2 coarse:size-11 fine:hover:bg-raised fine:hover:text-ink"
            >
              <ChevronRight className={cn("size-4", open && "rotate-90")} aria-hidden />
            </button>
          ) : (
            <span className="size-8 shrink-0" aria-hidden />
          )}
          <UserAvatar name={n.name} src={n.photoUrl} size="md" />
          <Link href={`/directory/${n.id}`} tabIndex={-1} className="min-w-0 flex-1 rounded-[6px]">
            <span className="block truncate text-ui font-semibold text-ink">
              {n.name}
              {you && <span className="font-normal text-ink-2"> · you</span>}
            </span>
            <span className="block truncate text-meta text-ink-2">
              {n.designation}
              {n.primaryTeam ? ` · ${n.primaryTeam}` : ""}
            </span>
          </Link>
          <span className="hidden text-meta text-ink-2 sm:block">
            <LocalTime timeZone={n.timezone} initialIso={initialIso} showWorking={false} className="text-meta" />
          </span>
          <span className="tabular hidden w-32 shrink-0 text-right text-meta text-ink-2 md:block">
            {n.descendantCount > 0 ? (n.children.length === n.descendantCount ? `${n.children.length} ${n.children.length === 1 ? "report" : "reports"}` : `${n.children.length} direct, ${n.descendantCount} in all`) : ""}
          </span>
        </div>
        {open && n.children.length > 0 && (
          <ul role="group" className="org-branch relative ml-[1.875rem] border-l border-line-strong pl-5 sm:ml-[2.0625rem]">
            {n.children.map((c, i) => renderNode(c, i + 1, n.children.length))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <div className="kw-settle space-y-4" style={{ "--i": 1 } as React.CSSProperties}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
          <Input ref={searchRef} data-shortcut-search type="search" value={q} onChange={(e) => reveal(e.target.value)} placeholder="Find someone" aria-label="Find someone in the org chart" className="pl-9" />
        </div>
        {q && (
          <span className="tabular text-meta text-ink-2" aria-live="polite">
            {matches.size} {matches.size === 1 ? "match" : "matches"}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button variant="outline" size="sm" onClick={() => setExpanded(collectIds(roots, 99))}>
            Expand all
          </Button>
          <Button variant="outline" size="sm" onClick={() => setExpanded(new Set())}>
            Collapse all
          </Button>
        </div>
      </div>
      <ul role="tree" aria-label="Reporting lines" className="org-tree kw-card max-w-4xl p-3 md:p-4 [&_.org-branch>.org-node]:before:absolute [&_.org-branch>.org-node]:before:top-7 [&_.org-branch>.org-node]:before:-left-5 [&_.org-branch>.org-node]:before:h-px [&_.org-branch>.org-node]:before:w-4 [&_.org-branch>.org-node]:before:bg-line-strong [&_.org-branch>.org-node]:before:content-[''] [&_.org-branch>.org-node:last-child]:after:absolute [&_.org-branch>.org-node:last-child]:after:top-[calc(1.75rem+1px)] [&_.org-branch>.org-node:last-child]:after:bottom-0 [&_.org-branch>.org-node:last-child]:after:-left-[calc(1.25rem+1px)] [&_.org-branch>.org-node:last-child]:after:w-px [&_.org-branch>.org-node:last-child]:after:bg-ground [&_.org-branch>.org-node:last-child]:after:content-['']">
        {roots.map((r, i) => renderNode(r, i + 1, roots.length))}
      </ul>
      <p className="text-meta text-ink-2">“Reports” counts the people below someone. Teams are on the Teams page.</p>
    </div>
  );
}
