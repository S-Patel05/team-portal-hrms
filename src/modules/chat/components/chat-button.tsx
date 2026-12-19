"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { NewDot } from "@/components/shell/count-badge";
import { MobileCell } from "@/components/shell/mobile-bar";
import { useChatUnread } from "./use-chat";

/**
 * Top-bar chat entry (CHAT-04, DIRECTION-V3 §9): an icon button with a dot when something is unread,
 * updated live over SSE. The dot is never a number in the top bar (the bell and Inbox carry counts);
 * the number is in the accessible name.
 */
export function ChatButton({ employeeId, className }: { employeeId: string; className?: string }) {
  const { data } = useChatUnread(employeeId);
  const pathname = usePathname();
  const unread = data ?? 0;
  const active = pathname === "/chat" || pathname.startsWith("/chat/");
  return (
    <Link
      href="/chat"
      aria-label={unread ? `Chat, ${unread} unread` : "Chat"}
      aria-current={active ? "page" : undefined}
      className={cn(
        "kw-control relative grid size-10 place-items-center rounded-[var(--r-control)] text-ink-2 transition-colors duration-(--dur-hover) ease-out fine:hover:bg-raised fine:hover:text-ink coarse:size-11",
        active && "bg-raised text-ink",
        className,
      )}
    >
      <MessageCircle className="size-5" aria-hidden />
      {unread > 0 && <NewDot className="absolute top-2 right-2" />}
    </Link>
  );
}

/** Phone bottom-bar Chat cell (DIRECTION-V3 §9): icon, word and a live dot for unread messages. */
export function ChatBarCell({ employeeId }: { employeeId: string }) {
  const { data } = useChatUnread(employeeId);
  const pathname = usePathname();
  const unread = data ?? 0;
  const active = pathname === "/chat" || pathname.startsWith("/chat/");
  return <MobileCell href="/chat" label="Chat" icon={MessageCircle} active={active} dot={unread > 0} ariaLabel={unread ? `Chat, ${unread} unread` : "Chat"} />;
}
