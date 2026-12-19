import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** tailwind-merge that knows the portal's custom text sizes (text-ui, text-cell, text-2xs…). */
const merge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["display", "head", "sub", "figure", "figure-sm", "standfirst", "read", "body", "ui", "cell", "colhead", "micro", "2xs"] }],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return merge(clsx(inputs));
}
