"use client";

import { Banknote, Download, Plus, Receipt, Repeat, Save } from "lucide-react";
import { useMobileNode } from "@/components/shell/mobile-bar";

const ICONS = { run: Banknote, add: Plus, receipt: Receipt, repeat: Repeat, download: Download, save: Save } as const;

/**
 * Registers the screen's primary action as the phone bar's raised node (DIRECTION.md §10).
 * Server pages mount this with an href; the node is the one orange object on phones, so the
 * in-page button falls back to Ink there.
 */
export function MoneyMobileNode({ label, href, icon = "run", onSelect }: { label: string; href?: string; icon?: keyof typeof ICONS; onSelect?: () => void }) {
  useMobileNode({ label, href, icon: ICONS[icon], onSelect });
  return null;
}
