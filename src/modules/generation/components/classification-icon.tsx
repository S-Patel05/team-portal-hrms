import { Hammer, Link2, SearchCheck, ShieldCheck, Sparkles, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Keep / Connect / Automate / Build (and "still needs discovery") as a coloured icon in a soft
 * circle (DIRECTION-V2 §2.4): green keeps what works, blue connects, purple is automation or AI,
 * amber may need building, grey is still unknown. Always shown beside the word, never alone.
 */
export type ClassificationKind = "keep" | "connect" | "automate" | "build" | "discover";

const KIND: Record<ClassificationKind, { icon: LucideIcon; cls: string }> = {
  keep: { icon: ShieldCheck, cls: "bg-ok-soft text-ok" },
  connect: { icon: Link2, cls: "bg-info-soft text-info-ink" },
  automate: { icon: Sparkles, cls: "bg-ai-soft text-ai" },
  build: { icon: Hammer, cls: "bg-warn-soft text-warn" },
  discover: { icon: SearchCheck, cls: "bg-neutral-soft text-neutral-text" },
};

export function ClassificationIcon({ kind, size = "md", className }: { kind: ClassificationKind; size?: "sm" | "md"; className?: string }) {
  const { icon: Icon, cls } = KIND[kind];
  return (
    <span aria-hidden className={cn("inline-grid shrink-0 place-items-center rounded-full", size === "sm" ? "size-5" : "size-8", cls, className)}>
      <Icon className={size === "sm" ? "size-3" : "size-4"} />
    </span>
  );
}
