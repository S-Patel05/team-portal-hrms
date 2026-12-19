import { Compass } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";
import { tourHref } from "./links";
import { tourVisibleForPermissions } from "./state";
import { TOURS } from "./tours";

/**
 * Command bar: "Take the tour" starts the next tour this person has not finished, on the page they
 * are on, and ranks first when you type "tour". Each app tour can also be started by name, but only
 * by people it has steps for (the same rule as Help), so nothing in the list does nothing.
 */
export const paletteActions: PaletteAction[] = [
  {
    id: "tour.start",
    label: "Take the tour",
    group: "Help",
    icon: Compass,
    keywords: ["tour", "guide", "walkthrough", "onboarding", "help", "how to", "getting started", "learn", "show me around"],
    href: tourHref("start"),
    lead: true,
  },
  ...TOURS.filter((t) => t.kind === "app").map(
    (t): PaletteAction => ({
      id: `tour.${t.id}`,
      label: `Tour: ${t.title}`,
      group: "Help",
      icon: Compass,
      keywords: ["tour", "guide", "walkthrough", ...t.summary.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3)],
      visible: (perms) => tourVisibleForPermissions(t, perms),
      href: tourHref(t.id),
    }),
  ),
];
