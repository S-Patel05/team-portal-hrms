import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * `cn` with the portal theme registered (src/app/globals.css): tailwind-merge must know that
 * `text-ui` / `text-meta` / `text-hero` are font sizes and `text-ink` / `text-ok-ink` are colours, or
 * it treats them as conflicting colours and drops one. Shadows and radii from the contract are listed
 * too (v3 roles plus the v2 names that modules still use).
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [
        // v3 roles (DIRECTION-V3 §5)
        "greeting",
        "hero",
        "page",
        "section",
        "row",
        "read",
        "body",
        "ui",
        "meta",
        "label",
        "badge",
        "figure",
        "figure-sm",
        "count",
        // v2 names
        "display",
        "head",
        "sub",
        "standfirst",
        "cell",
        "colhead",
        "micro",
        "2xs",
      ],
      shadow: ["1", "2", "3", "slab", "lift", "sheet", "node"],
      radius: ["xs", "sm", "md", "lg", "xl", "2xl", "3xl", "4xl", "keycap", "control", "tile", "overlay", "card", "sheet"],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
