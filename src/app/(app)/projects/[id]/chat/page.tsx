import { requirePageActor } from "@/platform/authz";
import { assertProjectAccess } from "@/modules/clients/service";
import { listChatMessages } from "@/modules/engine/chat";
import { listSources } from "@/modules/engine/sources";
import { ChatPanel } from "@/modules/engine/components/chat-panel";
import { ProjectLive } from "@/modules/engine/components/project-live";
import { projectOr404 } from "@/modules/clients/page-guard";

export const metadata = { title: "Ask AI" };

export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageActor();
  const { id } = await params;
  const { access } = await projectOr404(id, () => assertProjectAccess(actor, id, "read"));
  const [messages, sources] = await Promise.all([listChatMessages(actor, id), listSources(actor, id)]);
  return (
    <>
      <ProjectLive projectId={id} types={["chat.changed"]} />
      <ChatPanel
        projectId={id}
        timeZone={actor.timezone}
        canChat={access.contribute && !actor.readOnly}
        sourceCount={sources.filter((s) => s.status === "ready").length}
        messages={messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          status: m.status,
          authorName: m.authorName,
          authorPhotoFileId: m.authorPhotoFileId,
          model: m.model,
          provider: m.provider,
          runId: m.runId,
          createdAt: m.createdAt.toISOString(),
        }))}
      />
    </>
  );
}
