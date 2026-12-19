"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { AreaTile } from "@/components/shell/area-tile";
import { cn } from "@/lib/utils";
import { openChatChannel } from "../actions";
import type { ChannelDetail } from "../service";
import { Conversation } from "./conversation";

/**
 * "Discussion" card embedded on a project overview (CHAT-01) or an action item (CHAT-02):
 * the same live conversation as /chat, in a fixed-height panel with a link to open it full size.
 */
export function DiscussionPanel({
  channelRef,
  selfId,
  timeZone,
  title = "Discussion",
  description,
  className,
  conversationClassName = "h-[32rem]",
}: {
  /** `project:<id>` or `task:<id>`. */
  channelRef: string;
  selfId: string;
  timeZone: string;
  title?: string;
  description?: string;
  className?: string;
  /** Height of the live conversation area. */
  conversationClassName?: string;
}) {
  const [channel, setChannel] = useState<ChannelDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void openChatChannel({ ref: channelRef }).then((r) => {
      if (!live) return;
      if (r.ok) setChannel(r.data);
      else setError(r.error.message);
    });
    return () => {
      live = false;
    };
  }, [channelRef]);

  return (
    <section className={cn("overflow-hidden rounded-[var(--r-card)] border border-line bg-surface shadow-1", className)} aria-labelledby={`disc-${channelRef}`}>
      <header className="flex items-center gap-3 border-b border-line px-4 py-3 md:px-5">
        <AreaTile icon={MessagesSquare} hue="pink" size="md" />
        <div className="min-w-0 flex-1">
          <h2 id={`disc-${channelRef}`} className="text-row text-ink">
            {title}
          </h2>
          <p className="text-meta text-ink-2">
            {description ?? (channel ? `${channel.members.length} ${channel.members.length === 1 ? "person" : "people"} can read and reply` : "Team chat for this work")}
          </p>
        </div>
        <Button variant="outline" size="sm" asChild className="shrink-0 max-sm:size-11 max-sm:px-0">
          <Link href={`/chat?c=${channelRef}`} aria-label="Open in chat">
            <ExternalLink data-icon="inline-start" aria-hidden />
            <span className="max-sm:hidden">Open in chat</span>
          </Link>
        </Button>
      </header>
      {channel ? (
        <Conversation key={channel.id} channel={channel} selfId={selfId} timeZone={timeZone} compact className={conversationClassName} />
      ) : error ? (
        <p className="px-4 py-6 text-body text-ink-2">Couldn’t open this discussion. {error}</p>
      ) : (
        <div className="grid h-40 place-items-center">
          <Spinner className="size-5 text-ink-2" />
        </div>
      )}
    </section>
  );
}
