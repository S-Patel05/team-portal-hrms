import type { ReactNode } from "react";
import { Sparkles } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { PresenceGlyph, type PresenceTone } from "./glyphs";

export function initialsOf(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/**
 * Sizes 20 / 26 / 32 / 40 / 56 / 72. Initials are at least 11px and bold; avatars under 26px show no
 * initials (DIRECTION-V3 §4.7), so the name must sit beside them.
 */
const SIZES = {
  "2xs": "size-5",
  xs: "size-[1.625rem] text-[0.6875rem]",
  sm: "size-8 text-[0.75rem]",
  md: "size-10 text-[0.875rem]",
  lg: "size-14 text-[1.125rem]",
  xl: "size-[4.5rem] text-[1.375rem]",
};

/**
 * Initials tints (--av1…8): a stable colour per person from a hash of the name, so faces are told apart
 * at a glance. Every pair is 6:1 or better in both themes (7:1 in High contrast). The name, never the
 * colour, carries identity.
 */
const TINTS = [
  "bg-av1-bg text-av1-ink",
  "bg-av2-bg text-av2-ink",
  "bg-av3-bg text-av3-ink",
  "bg-av4-bg text-av4-ink",
  "bg-av5-bg text-av5-ink",
  "bg-av6-bg text-av6-ink",
  "bg-av7-bg text-av7-ink",
  "bg-av8-bg text-av8-ink",
];

export function tintFor(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return TINTS[h % TINTS.length];
}

/**
 * Avatar (DIRECTION-V3 §4.7): the Google photo first, otherwise initials on a measured tint. Circles for
 * people, rounded squares (28%) for projects and clients, the sparkles shape for AI. An optional
 * presence glyph sits bottom-right on a 2px ring in the card colour; the presence WORD must appear in
 * the same row or in the accessible name.
 */
export function UserAvatar({
  name,
  src,
  size = "sm",
  presence,
  shape = "person",
  className,
}: {
  name: string;
  src?: string | null;
  size?: keyof typeof SIZES;
  presence?: ReactNode;
  shape?: "person" | "project" | "ai";
  className?: string;
}) {
  const round = shape === "person" ? "rounded-full" : "rounded-[28%]";
  const showInitials = size !== "2xs";
  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      <Avatar className={cn(SIZES[size], round, "after:rounded-[inherit]")}>
        {src ? <AvatarImage src={src} alt="" className={cn("object-cover", round)} /> : null}
        <AvatarFallback className={cn(round, "font-bold tracking-[0.01em]", shape === "ai" ? "bg-ai-bg text-ai-ink" : tintFor(name))}>
          {shape === "ai" ? <Sparkles className="size-1/2" aria-hidden /> : showInitials ? initialsOf(name) : null}
        </AvatarFallback>
      </Avatar>
      {presence && <span className="absolute -right-0.5 -bottom-0.5 grid place-items-center rounded-full bg-surface p-[2px]">{presence}</span>}
    </span>
  );
}

/** Presence dot for avatars and rows (modules map their statuses to these tones). Always labelled. */
export function PresenceDot({ tone, label }: { tone: PresenceTone; label: string }) {
  return <PresenceGlyph status={tone} size={10} label={label} />;
}
