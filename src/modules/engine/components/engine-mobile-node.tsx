"use client";

import { FileDown, FilePlus2, MessageSquareReply, MessageSquareText, type LucideIcon } from "lucide-react";
import { useMobileNode } from "@/components/shell/mobile-bar";

const ICONS: Record<EngineNodeIcon, LucideIcon> = {
  chat: MessageSquareText,
  answer: MessageSquareReply,
  add: FilePlus2,
  export: FileDown,
};
export type EngineNodeIcon = "chat" | "answer" | "add" | "export";

/**
 * Registers the screen's primary action as the phone bar's raised node (DIRECTION.md §10).
 * Renders nothing; the node is a link so the bar never needs this surface's client state.
 * The icon is named, not passed, so server pages can mount it.
 */
export function EngineMobileNode({ label, href, icon = "chat" }: { label: string; href: string; icon?: EngineNodeIcon }) {
  useMobileNode({ label, href, icon: ICONS[icon] });
  return null;
}
