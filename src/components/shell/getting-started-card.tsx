"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, ChevronRight, EyeOff, Sparkle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { toastUndo } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import { isSeen, visitedKey, writeGsCookie, type GettingStartedId, type GettingStartedItem, type GettingStartedState } from "./getting-started";
import { openShortcuts } from "./shortcuts-dialog";
import { UI_PREFS_KEY } from "./ui-prefs";
import { useFinePointer, useStoredValue } from "./use-media";

const readVisitedRaw = () => {
  try {
    return window.localStorage.getItem(visitedKey()) ?? "[]";
  } catch {
    return "[]";
  }
};

function useVisited(): string[] {
  const raw = useStoredValue(readVisitedRaw, "[]", "kw:visited");
  return useMemo(() => {
    try {
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }, [raw]);
}

function appearanceChosenHere() {
  try {
    return window.localStorage.getItem(UI_PREFS_KEY) !== null || window.localStorage.getItem("kw-theme-v2") !== null;
  } catch {
    return false;
  }
}

/**
 * The Getting started list (DIRECTION-V3 §11.1). On Home it is a card under the hero for the first 14
 * days or until every item is done; "Hide this list" hides it (with Undo) and Help → Getting started
 * reopens it. In the Help sheet (`variant="sheet"`) it is always shown.
 */
export function GettingStartedCard({
  items: allItems,
  serverDone = [],
  initial,
  variant = "card",
  className,
}: {
  items: GettingStartedItem[];
  /** Items the server already knows are done (clocked in, report sent, theme saved …). */
  serverDone?: GettingStartedId[];
  initial: GettingStartedState | null;
  variant?: "card" | "sheet";
  className?: string;
}) {
  const visited = useVisited();
  const [state, setState] = useState<GettingStartedState | null>(initial);
  const appearance = useStoredValue(appearanceChosenHere, false, "kw:appearance");
  // Keyboard-only steps (shortcuts) never show on touch devices.
  const keyboard = useFinePointer();
  const items = useMemo(() => allItems.filter((i) => keyboard || !i.keyboardOnly), [allItems, keyboard]);

  // First time Home shows the list: remember when, so it can retire after 14 days (read by the server).
  useEffect(() => {
    if (!initial) writeGsCookie({ first: Date.now(), hidden: false });
  }, [initial]);

  const done = useMemo(() => {
    const set = new Set<GettingStartedId>(serverDone);
    for (const i of items) if (isSeen(i, visited)) set.add(i.id);
    if (appearance) set.add("appearance");
    return set;
  }, [items, serverDone, visited, appearance]);

  const count = items.filter((i) => done.has(i.id)).length;
  const allDone = count === items.length;

  // Event handler (not render): the "first seen" time is kept, only `hidden` changes.
  const setHidden = (hidden: boolean) => {
    const next = { first: state?.first ?? Date.now(), hidden };
    writeGsCookie(next);
    setState(next);
  };

  // Home decides the 14-day window on the server (no flash); here the card leaves when hidden or done.
  if (items.length === 0) return null;
  if (variant === "card" && (state?.hidden || allDone)) return null;

  const list = (
    <ol className="flex flex-col">
      {items.map((item, n) => {
        const isDone = done.has(item.id);
        const inner = (
          <>
            <span
              aria-hidden
              className={cn(
                "grid size-7 shrink-0 place-items-center rounded-full text-meta font-bold",
                isDone ? "bg-ok-solid text-surface" : "border-[1.5px] border-dashed border-line-control text-ink-2",
              )}
            >
              {isDone ? <Check className="size-4 stroke-[3]" /> : n + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className={cn("block text-body font-semibold", isDone ? "text-ink-2 line-through decoration-line-strong" : "text-ink")}>
                {item.title}
                <span className="sr-only">{isDone ? " (done)" : " (not done yet)"}</span>
              </span>
              <span className="mt-0.5 block text-ui font-normal text-ink-2">{item.hint}</span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-ink-3" aria-hidden />
          </>
        );
        const cls = "kw-control flex min-h-14 items-center gap-3.5 rounded-[var(--r-control)] px-3 py-2.5 transition-colors duration-(--dur-hover) fine:hover:bg-raised";
        return (
          <li key={item.id} className="border-t border-line first:border-t-0">
            {item.href === "#shortcuts" ? (
              <button type="button" onClick={() => openShortcuts()} className={cn(cls, "w-full text-left")}>
                {inner}
              </button>
            ) : (
              <Link href={item.href} className={cls}>
                {inner}
              </Link>
            )}
          </li>
        );
      })}
    </ol>
  );

  const header = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="min-w-0 flex-1">
        <h2 id="getting-started-title" className="kw-sub text-ink">
          Getting started
        </h2>
        <p className="mt-0.5 text-ui font-normal text-ink-2">
          <span className="tabular font-semibold text-ink">
            {count} of {items.length}
          </span>{" "}
          done. Each step opens the real page and ticks itself.
        </p>
      </div>
      {variant === "card" ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setHidden(true);
            toastUndo("Getting started hidden", { description: "Open it again from Help.", onUndo: () => setHidden(false) });
          }}
        >
          <EyeOff aria-hidden /> Hide this list
        </Button>
      ) : state?.hidden ? (
        <Button variant="outline" size="sm" onClick={() => setHidden(false)}>
          <Sparkle aria-hidden /> Show on Home again
        </Button>
      ) : null}
      <Progress value={(count / items.length) * 100} aria-label={`${count} of ${items.length} done`} className="basis-full" />
    </div>
  );

  if (variant === "sheet") {
    return (
      <section aria-labelledby="getting-started-title" className={cn("flex flex-col gap-3", className)}>
        {header}
        {list}
      </section>
    );
  }
  return (
    <section aria-labelledby="getting-started-title" className={cn("slab", className)}>
      <div className="px-5 pt-5 pb-2 md:px-6">{header}</div>
      <div className="px-2 pb-2 md:px-3">{list}</div>
    </section>
  );
}
