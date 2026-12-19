import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/**
 * State dots (DIRECTION-V2 §2.4). State always carries a word beside the dot; dots use the bright
 * status colours (green / amber / red) plus a shape, so they still read in greyscale: filled / half / ink / hollow / dash / struck
 * for presence, tick / half / slash beside state words, and the 14px task square.
 */
export type GlyphShape = "filled" | "half" | "ink" | "hollow" | "dash" | "struck" | "tick" | "slash";
export type GlyphColor = "ok" | "warn" | "bad" | "ink" | "muted";

const COLOR: Record<GlyphColor, string> = {
  ok: "var(--ok-dot)",
  warn: "var(--warn-dot)",
  bad: "var(--bad-dot)",
  ink: "var(--ink)",
  muted: "var(--ink-subtle)",
};

export function StateGlyph({ shape, color, size = 10, className, label }: { shape: GlyphShape; color?: GlyphColor; size?: 8 | 10 | 14; className?: string; label?: string }) {
  const fallback: GlyphColor = shape === "filled" || shape === "tick" ? "ok" : shape === "half" ? "warn" : shape === "slash" ? "bad" : shape === "ink" ? "ink" : "muted";
  return (
    <span
      className={cn("glyph", className)}
      data-shape={shape}
      style={{ "--glyph-size": `${size / 16}rem`, "--glyph-color": COLOR[color ?? fallback] } as CSSProperties}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

/** Presence vocabulary → glyph. `tone` is the presence module's four-tone summary. */
export type PresenceLike = "available" | "away" | "in_meeting" | "on_break" | "lunch" | "prayer" | "focus" | "off" | "on_leave" | "offline";
export type PresenceTone = "available" | "busy" | "away" | "offline";

export function presenceShape(status: PresenceLike | PresenceTone): { shape: GlyphShape; color: GlyphColor } {
  switch (status) {
    case "available":
      return { shape: "filled", color: "ok" };
    case "in_meeting":
    case "on_break":
    case "lunch":
    case "prayer":
    case "busy":
      return { shape: "half", color: "warn" };
    case "focus":
      return { shape: "ink", color: "ink" };
    case "away":
      return { shape: "hollow", color: "muted" };
    case "off":
    case "offline":
      return { shape: "dash", color: "muted" };
    case "on_leave":
      return { shape: "struck", color: "muted" };
    default:
      return { shape: "hollow", color: "muted" };
  }
}

export function PresenceGlyph({ status, size = 10, label, className }: { status: PresenceLike | PresenceTone; size?: 8 | 10 | 14; label?: string; className?: string }) {
  const { shape, color } = presenceShape(status);
  return <StateGlyph shape={shape} color={color} size={size} label={label} className={className} />;
}

/** Task square (14px): empty = to do · half = in progress · ticked = done · Bad slash = blocked. */
export function TaskSquare({ state, className, label }: { state: "todo" | "in_progress" | "done" | "blocked"; className?: string; label?: string }) {
  return <span className={cn("sq", className)} data-s={state} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}
