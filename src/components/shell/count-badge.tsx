import { cn } from "@/lib/utils";

/** "99+" above 99 (DIRECTION-V3 §9 Count badge). */
export function formatCount(n: number): string {
  return n > 99 ? "99+" : String(Math.max(0, Math.floor(n)));
}

/**
 * Count badge (DIRECTION-V3 §9): white digits on red in both themes (dark High contrast: dark digits on
 * light red), 11px bold, capped at 99+, with a 2px ring in the colour of what it sits on. It counts
 * ONLY what needs the person (Needs you, mentions and direct messages), so it is never decoration.
 * The number is hidden from assistive tech: put the words in the control's accessible name
 * ("Inbox, 4 need you").
 */
export function CountBadge({ count, className, ring = "canvas" }: { count: number; className?: string; ring?: "canvas" | "surface" | "sidebar" | "overlay" }) {
  if (!count || count <= 0) return null;
  return (
    <span
      aria-hidden
      data-slot="count"
      className={cn(
        "kw-count",
        ring === "surface" && "[--kw-count-ring:var(--surface)]",
        ring === "sidebar" && "[--kw-count-ring:var(--sidebar)]",
        ring === "overlay" && "[--kw-count-ring:var(--overlay)]",
        className,
      )}
    >
      {formatCount(count)}
    </span>
  );
}

/** A dot for "something new" where a number would overstate it (chat mentions without a count). */
export function NewDot({ className, ring = "canvas" }: { className?: string; ring?: "canvas" | "surface" | "sidebar" | "overlay" }) {
  return (
    <span
      aria-hidden
      data-slot="new-dot"
      className={cn(
        "inline-block size-2.5 rounded-full bg-count-bg shadow-[0_0_0_2px_var(--kw-dot-ring)]",
        ring === "canvas" && "[--kw-dot-ring:var(--canvas)]",
        ring === "surface" && "[--kw-dot-ring:var(--surface)]",
        ring === "sidebar" && "[--kw-dot-ring:var(--sidebar)]",
        ring === "overlay" && "[--kw-dot-ring:var(--overlay)]",
        className,
      )}
    />
  );
}
