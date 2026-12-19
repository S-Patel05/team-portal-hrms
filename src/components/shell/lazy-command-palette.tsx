"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { usePalette } from "./palette-context";

const CommandPalette = dynamic(() => import("./command-palette").then((m) => m.CommandPalette), { ssr: false });

/**
 * The command bar (cmdk, every module's palette actions) loads on first open instead of with
 * every page. ⌘K and the trigger live in PaletteProvider / PaletteTrigger, which are always loaded;
 * once opened, the palette stays mounted so later opens are instant.
 */
export function LazyCommandPalette(props: { permissions: string[]; readOnly: boolean; actorName?: string; timeZone?: string }) {
  const { open } = usePalette();
  const [mounted, setMounted] = useState(false);
  if (open && !mounted) setMounted(true);
  return mounted ? <CommandPalette {...props} /> : null;
}
