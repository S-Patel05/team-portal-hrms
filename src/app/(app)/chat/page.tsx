import { Suspense } from "react";
import { requirePageActor } from "@/platform/authz";
import { ChatApp } from "@/modules/chat/components/chat-app";

export const metadata = { title: "Chat" };

/** Team chat (CHAT-01..08). Every signed-in person can chat; each conversation authorizes itself. */
export default async function ChatPage() {
  const actor = await requirePageActor();
  return (
    <Suspense>
      <ChatApp selfId={actor.employeeId} timeZone={actor.timezone} />
    </Suspense>
  );
}
