"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRealtime, type RealtimeEvent } from "@/platform/realtime/client";
import { chatRealtimeChannel } from "../constants";
import { getChatChannels, getChatUnread } from "../actions";

export const CHAT_UNREAD_KEY = ["chat", "unread"] as const;
export const CHAT_CHANNELS_KEY = ["chat", "channels"] as const;

export type ChatEvent = RealtimeEvent & { data: { type: string; channelId?: string; messageId?: string; employeeId?: string; name?: string; authorId?: string } };

/** Subscribe to this person's chat events (`chat:<employeeId>`). */
export function useChatEvents(employeeId: string, onEvent: (e: ChatEvent) => void, onPoll?: () => void) {
  const channel = chatRealtimeChannel(employeeId);
  useRealtime((e) => e.channel === channel, (e) => onEvent(e as ChatEvent), onPoll);
}

/** Unread total for the top-bar badge; refreshed by every message/read event for this person. */
export function useChatUnread(employeeId: string) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: CHAT_UNREAD_KEY,
    queryFn: async () => {
      const r = await getChatUnread({});
      if (!r.ok) throw new Error(r.error.message);
      return r.data.total;
    },
    refetchInterval: 120_000,
  });
  useChatEvents(
    employeeId,
    (e) => {
      if (e.data.type === "chat.typing" || e.data.type === "chat.reaction" || e.data.type === "chat.message.updated") return;
      void qc.invalidateQueries({ queryKey: CHAT_UNREAD_KEY });
      void qc.invalidateQueries({ queryKey: CHAT_CHANNELS_KEY });
    },
    () => void qc.invalidateQueries({ queryKey: CHAT_UNREAD_KEY }),
  );
  return q;
}

export function useChatChannels() {
  return useQuery({
    queryKey: CHAT_CHANNELS_KEY,
    queryFn: async () => {
      const r = await getChatChannels({});
      if (!r.ok) throw new Error(r.error.message);
      return r.data;
    },
    refetchInterval: 120_000,
  });
}
