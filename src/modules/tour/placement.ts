/**
 * Coach-mark geometry (pure, client-safe, unit-tested): where the card goes beside the spotlight.
 */
import type { TourPlacement } from "./types";

export const GAP = 12;
export const PAD = 6;
export const EDGE = 12;

export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/**
 * Where the coach mark goes: beside the spotlight on the preferred side when it fits, otherwise the
 * first side that fits, otherwise docked to the bottom of the screen. Pure (unit-tested).
 */
export function placeCard(
  target: Rect | null,
  card: { width: number; height: number },
  view: { width: number; height: number; bottomInset?: number },
  preferred: TourPlacement = "auto",
): { top: number; left: number; side: TourPlacement | "center" | "dock" } {
  const maxBottom = view.height - (view.bottomInset ?? 0) - EDGE;
  const clampLeft = (x: number) => Math.min(Math.max(EDGE, x), Math.max(EDGE, view.width - card.width - EDGE));
  const clampTop = (y: number) => Math.min(Math.max(EDGE, y), Math.max(EDGE, maxBottom - card.height));
  if (!target) return { top: clampTop((view.height - card.height) / 2), left: clampLeft((view.width - card.width) / 2), side: "center" };
  const t = { top: target.top - PAD, left: target.left - PAD, bottom: target.top + target.height + PAD, right: target.left + target.width + PAD };
  const cx = target.left + target.width / 2;
  const tries: Record<Exclude<TourPlacement, "auto">, () => { top: number; left: number } | null> = {
    bottom: () => (t.bottom + GAP + card.height <= maxBottom ? { top: t.bottom + GAP, left: clampLeft(cx - card.width / 2) } : null),
    top: () => (t.top - GAP - card.height >= EDGE ? { top: t.top - GAP - card.height, left: clampLeft(cx - card.width / 2) } : null),
    right: () => (t.right + GAP + card.width <= view.width - EDGE ? { top: clampTop(target.top), left: t.right + GAP } : null),
    left: () => (t.left - GAP - card.width >= EDGE ? { top: clampTop(target.top), left: t.left - GAP - card.width } : null),
  };
  const order: Exclude<TourPlacement, "auto">[] = ["bottom", "top", "right", "left"];
  const first = preferred === "auto" ? order : [preferred, ...order.filter((s) => s !== preferred)];
  for (const side of first) {
    const at = tries[side]();
    if (at) return { ...at, side };
  }
  return { top: clampTop(maxBottom - card.height), left: clampLeft((view.width - card.width) / 2), side: "dock" };
}

