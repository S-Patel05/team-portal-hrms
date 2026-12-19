"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useFinePointer, useMediaQuery } from "@/components/shell/use-media";
import { cn } from "@/lib/utils";
import { PAD, placeCard, type Rect } from "../placement";
import type { TourDef, TourStep } from "../types";

/** How long to look for a step's element before showing the step as a centred card. */
const FIND_MS = 2500;
/** The shell (top bar, sidebar) is on screen from the first paint: give up on its anchors sooner. */
const FIND_SHELL_MS = 500;

/** The first element carrying `data-tour="<name>"` that is actually on screen (has a size). */
export function findAnchor(name: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const els = document.querySelectorAll<HTMLElement>(`[data-tour="${CSS.escape(name)}"]`);
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden") return el;
  }
  return null;
}

function sameRect(a: Rect | null, b: Rect | null) {
  return !!a && !!b && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.left - b.left) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}

function reducedMotion() {
  return document.documentElement.getAttribute("data-motion") === "reduce" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Focus to give back when the tour ends (the control that started it). */
let opener: HTMLElement | null = null;

/**
 * One coach mark: a spotlight cut out of a light scrim around the step's element, and a small,
 * non-modal card beside it with the step, Back / Next (Done on the last step), progress dots and a
 * close button. Nothing here takes pointer events except the card, so the page stays usable.
 * Keys: → next, ← back, Esc stops (the place is kept). Reduce motion removes every movement.
 */
export function TourOverlay({
  tour,
  step,
  index,
  total,
  waitForPage,
  nextTour,
  onNext,
  onBack,
  onExit,
  onStartNext,
}: {
  tour: TourDef;
  step: TourStep;
  index: number;
  total: number;
  /** The step's page is still opening. */
  waitForPage: boolean;
  nextTour: TourDef | null;
  onNext: () => void;
  onBack: () => void;
  onExit: () => void;
  onStartNext: (id: string) => void;
}) {
  const phone = useMediaQuery("(max-width: 1023px)");
  const fine = useFinePointer();
  const anchor = phone && step.phoneAnchor !== undefined ? step.phoneAnchor : step.anchor;
  const stepKey = `${tour.id}:${step.id}:${anchor ?? ""}`;
  const [found, setFound] = useState<{ key: string; el: HTMLElement | null } | null>(null);
  const target = found?.key === stepKey ? found.el : undefined; // undefined = still looking
  const [rect, setRect] = useState<Rect | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const [cardSize, setCardSize] = useState({ width: 360, height: 220 });
  const [view, setView] = useState({ width: 1024, height: 768, bottomInset: 0 });
  const last = index === total - 1;
  // Many steps: thinner dots so they stay on one line beside the buttons.
  const dense = total > 10;

  // Remember who opened the tour, once per run.
  useEffect(() => {
    if (!opener) opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  }, []);

  const giveFocusBack = useCallback(() => {
    const el = opener;
    opener = null;
    if (el?.isConnected) el.focus({ preventScroll: true });
  }, []);

  // Look for the element (pages stream in), then bring it into view.
  useEffect(() => {
    if (waitForPage) return;
    if (!anchor) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- a step without an element is decided at once
      setFound({ key: stepKey, el: null });
      return;
    }
    const startedAt = Date.now();
    let timer = 0;
    const look = () => {
      const el = findAnchor(anchor);
      if (el) {
        const r = el.getBoundingClientRect();
        const offscreen = r.top < 72 || r.bottom > window.innerHeight - 24;
        if (offscreen) el.scrollIntoView({ block: r.height > window.innerHeight * 0.6 ? "start" : "center", behavior: reducedMotion() ? "auto" : "smooth" });
        setFound({ key: stepKey, el });
        return;
      }
      if (Date.now() - startedAt > (anchor.startsWith("shell.") ? FIND_SHELL_MS : FIND_MS)) {
        setFound({ key: stepKey, el: null });
        return;
      }
      timer = window.setTimeout(look, 120);
    };
    look();
    return () => window.clearTimeout(timer);
  }, [anchor, stepKey, waitForPage]);

  // Follow the element while the page scrolls, resizes or settles.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const vv = { width: window.innerWidth, height: window.innerHeight, bottomInset: phone ? 72 : 0 };
      setView((v) => (v.width === vv.width && v.height === vv.height && v.bottomInset === vv.bottomInset ? v : vv));
      if (target && target.isConnected) {
        const r = target.getBoundingClientRect();
        const next = { top: r.top, left: r.left, width: r.width, height: r.height };
        setRect((prev) => (sameRect(prev, next) ? prev : next));
      } else setRect((prev) => (prev === null ? prev : null));
      raf = window.requestAnimationFrame(tick);
    };
    tick();
    return () => window.cancelAnimationFrame(raf);
  }, [target, phone]);

  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const measure = () => setCardSize((s) => (s.width === el.offsetWidth && s.height === el.offsetHeight ? s : { width: el.offsetWidth, height: el.offsetHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  });

  // Each step speaks: move focus to the card so screen readers read the title and the words.
  const ready = target !== undefined && !waitForPage;
  useEffect(() => {
    if (ready) card.current?.focus({ preventScroll: true });
  }, [ready, stepKey]);

  const exit = useCallback(() => {
    onExit();
    giveFocusBack();
  }, [onExit, giveFocusBack]);

  const next = useCallback(() => {
    if (last) giveFocusBack();
    onNext();
  }, [last, onNext, giveFocusBack]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const active = document.activeElement;
      const inCard = !!active && !!card.current?.contains(active);
      // Another dialog or sheet holds focus: its keys win.
      if (!inCard && active?.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return;
      const typing = !!active && !inCard && (active.matches("input, textarea, select") || (active as HTMLElement).isContentEditable);
      if (e.key === "Escape") {
        e.preventDefault();
        exit();
      } else if (typing) {
        return;
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        next();
      } else if (e.key === "ArrowLeft" && index > 0) {
        e.preventDefault();
        onBack();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exit, next, onBack, index]);

  const pos = placeCard(ready ? rect : null, cardSize, view, step.placement);
  // Keep the ring (2px outside the hole) inside the viewport on every side: an avatar at the far
  // right of a phone's top bar must not lose its right edge.
  const hole = (() => {
    if (!rect || !ready) return null;
    const EDGE = 4;
    const top = Math.max(EDGE, rect.top - PAD);
    const left = Math.max(EDGE, rect.left - PAD);
    const right = Math.min(view.width - EDGE, rect.left + rect.width + PAD);
    const bottom = Math.min(view.height - EDGE, rect.top + rect.height + PAD);
    return { top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  })();
  const titleId = `tour-${tour.id}-${step.id}-title`;
  const bodyId = `tour-${tour.id}-${step.id}-body`;

  return (
    <div className="pointer-events-none fixed inset-0 z-[60]" data-tour-overlay="">
      {/* The scrim with a hole over the element (or a plain light scrim for a centred step). */}
      {ready && hole && (
        <div
          key="hole"
          aria-hidden
          className="absolute rounded-[14px] transition-[top,left,width,height] duration-(--dur-settle) ease-(--ease-out) motion-reduce:transition-none"
          style={{ ...hole, boxShadow: "0 0 0 2px var(--action), 0 0 0 200vmax color-mix(in oklab, var(--scrim) 80%, transparent)" }}
        />
      )}
      {ready && !hole && <div key="full" aria-hidden className="absolute inset-0" style={{ background: "color-mix(in oklab, var(--scrim) 70%, transparent)" }} />}

      <div
        ref={card}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        tabIndex={-1}
        data-tour-card=""
        className={cn(
          "pointer-events-auto absolute w-[min(22.5rem,calc(100vw-1.5rem))] rounded-[var(--r-card)] border border-line bg-overlay p-5 text-ink shadow-3 outline-none",
          "transition-[opacity,transform] duration-(--dur-pop) ease-(--ease-out) motion-reduce:transition-none",
          ready ? "opacity-100" : "invisible opacity-0",
        )}
        style={{ top: pos.top, left: pos.left }}
      >
        <div className="flex items-start gap-3">
          <p className="min-w-0 flex-1 text-meta text-ink-2">
            {tour.title}
            <span className="tabular"> · {index + 1} of {total}</span>
          </p>
          <Button variant="ghost" size="icon-sm" className="-mt-1.5 -mr-2" onClick={exit} aria-label="Stop the tour. You can resume it from Help." title="Stop the tour (Esc)">
            <X aria-hidden />
          </Button>
        </div>
        <h2 id={titleId} className="mt-1 kw-sub text-ink">
          {step.title}
        </h2>
        <p id={bodyId} className="mt-1.5 text-body text-ink-2">
          {phone && step.phoneBody ? step.phoneBody : step.body}
        </p>
        {step.cta && (
          <Button asChild variant="link" className="mt-2">
            <Link href={step.cta.href} onClick={exit}>
              {step.cta.label}
              <ArrowRight aria-hidden />
            </Link>
          </Button>
        )}

        <div className="mt-4 flex items-center gap-3">
          <div aria-hidden className={cn("flex min-w-0 flex-1 items-center overflow-hidden", dense ? "gap-[3px]" : "gap-1")}>
            {Array.from({ length: total }, (_, i) => (
              <span
                key={i}
                className={cn(
                  "h-1.5 shrink-0 rounded-full transition-[width,background-color] duration-(--dur-hover) motion-reduce:transition-none",
                  i === index ? (dense ? "w-3 bg-action" : "w-4 bg-action") : cn(dense ? "w-1" : "w-1.5", i < index ? "bg-ink-3" : "bg-line-strong"),
                )}
              />
            ))}
          </div>
          <span className="sr-only">
            Step {index + 1} of {total}
          </span>
          {index > 0 && (
            <Button variant="ghost" size="sm" onClick={onBack}>
              <ArrowLeft aria-hidden /> Back
            </Button>
          )}
          {last && nextTour ? (
            <Button variant="ghost" size="sm" onClick={next}>
              Done
            </Button>
          ) : (
            <Button size="sm" onClick={next}>
              {last ? (
                <>
                  <Check aria-hidden /> Done
                </>
              ) : (
                <>
                  Next <ArrowRight aria-hidden />
                </>
              )}
            </Button>
          )}
        </div>
        {last && nextTour && (
          <div className="mt-3 border-t border-line pt-3">
            <Button className="w-full" onClick={() => onStartNext(nextTour.id)}>
              Next tour: {nextTour.title}
            </Button>
            <p className="mt-1.5 text-meta text-ink-2">About {nextTour.minutes} minutes. {nextTour.summary}</p>
          </div>
        )}
        {fine && <p className="mt-3 hidden text-meta text-ink-3 fine:block">← → to move · Esc to stop</p>}
      </div>
    </div>
  );
}
