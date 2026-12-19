/**
 * Area colours (DIRECTION-V3 §4.6): one hue per product area, on its nav glyph and on content tiles,
 * always with the label beside it. Wayfinding only: never text, never status. The class strings are
 * written out in full so Tailwind sees them. Client-safe.
 */
export type AreaHue = "gold" | "blue" | "green" | "pink" | "sky" | "indigo" | "teal" | "red" | "lime" | "slate";

/** Glyph colour (nav icons, small marks). 3:1 or better on the sidebar and on its own tile. */
export const AREA_GLYPH: Record<AreaHue, string> = {
  gold: "text-a-gold",
  blue: "text-a-blue",
  green: "text-a-green",
  pink: "text-a-pink",
  sky: "text-a-sky",
  indigo: "text-a-indigo",
  teal: "text-a-teal",
  red: "text-a-red",
  lime: "text-a-lime",
  slate: "text-a-slate",
};

/** Tile = soft area fill with the glyph colour on it (area tiles, quick actions, row tiles). */
export const AREA_TILE: Record<AreaHue, string> = {
  gold: "bg-a-gold-tile text-a-gold",
  blue: "bg-a-blue-tile text-a-blue",
  green: "bg-a-green-tile text-a-green",
  pink: "bg-a-pink-tile text-a-pink",
  sky: "bg-a-sky-tile text-a-sky",
  indigo: "bg-a-indigo-tile text-a-indigo",
  teal: "bg-a-teal-tile text-a-teal",
  red: "bg-a-red-tile text-a-red",
  lime: "bg-a-lime-tile text-a-lime",
  slate: "bg-a-slate-tile text-a-slate",
};
