import { notFound } from "next/navigation";
import { requirePageActor } from "@/platform/authz";
import { assertProjectAccess } from "@/modules/clients/service";
import { projectOr404 } from "@/modules/clients/page-guard";
import { DiscussionPanel } from "@/modules/chat/components/discussion-panel";

export const metadata = { title: "Team chat" };

/** CHAT-01: the project's human team channel, full height (the AI assistant lives on "Ask AI"). */
export default async function ProjectTeamChatPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageActor();
  const { id } = await params;
  const { access } = await projectOr404(id, () => assertProjectAccess(actor, id, "read"));
  if (!access.isMember && !access.manage) notFound();
  return (
    <DiscussionPanel
      channelRef={`project:${id}`}
      selfId={actor.employeeId}
      timeZone={actor.timezone}
      title="Team chat"
      description="Everyone on this project can read and reply. Mention someone with @ to notify them."
      conversationClassName="h-[calc(100dvh-26.5rem)] min-h-[22rem]"
    />
  );
}
