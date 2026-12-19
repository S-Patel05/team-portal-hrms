import { defineSubscriber, type EventSubscriber, type JobDefinition } from "@/platform/jobs/types";
import { CHAT_POSTED_TOPIC } from "./constants";

/** Module "chat" background work: mention + DM notifications after a message commits (CHAT-05). */
export const jobs: JobDefinition[] = [];

export const subscribers: EventSubscriber[] = [
  defineSubscriber<{ messageId: string; mentionIds?: string[] }>({
    name: "chat.notify-on-message",
    topic: CHAT_POSTED_TOPIC,
    handler: async (event) => {
      const { deliverMessageNotifications } = await import("./service");
      await deliverMessageNotifications(event.payload.messageId, event.payload.mentionIds ?? []);
    },
  }) as unknown as EventSubscriber,
];
