"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { DomainError } from "@/platform/errors";
import { createFileUrl, fileFromFormData } from "@/platform/storage";
import { addTextSource, deleteSource, getSource, redigestSource, startIntakeBrief, uploadSource } from "./sources";
import { sendChatMessage, stopChatReply } from "./chat";
import { cancelRun, getRunForActor, resumeRun } from "./runs";

/** Engine server actions: sources (ENG-02), chat (ENG-03), runs (ENG-08). Owner: ENGINE. */

const uuid = z.string().uuid();

export const uploadSourceAction = defineAction({
  name: "engine.source.upload",
  permission: "engine.run",
  input: z.instanceof(FormData),
  handler: async ({ actor, input }) => {
    const projectId = z.string().uuid().parse(input.get("projectId"));
    const note = input.get("note");
    const file = await fileFromFormData(input, "file");
    if (!file) throw new DomainError("Choose a file to upload.");
    const source = await uploadSource(actor, projectId, { filename: file.filename, body: file.body, note: typeof note === "string" ? note : null });
    revalidatePath(`/projects/${projectId}/sources`);
    return { id: source.id, title: source.title };
  },
});

export const addTextSourceAction = defineAction({
  name: "engine.source.text",
  permission: "engine.run",
  input: z.object({
    projectId: uuid,
    title: z.string().trim().min(1, "Required").max(200),
    text: z.string().min(20, "Paste at least a few sentences").max(300_000),
    note: z.string().max(1000).optional().nullable(),
  }),
  handler: async ({ actor, input }) => {
    const source = await addTextSource(actor, input.projectId, input);
    revalidatePath(`/projects/${input.projectId}/sources`);
    return { id: source.id };
  },
});

export const deleteSourceAction = defineAction({
  name: "engine.source.remove",
  permission: "engine.run",
  input: z.object({ sourceId: uuid, projectId: uuid }),
  handler: async ({ actor, input }) => {
    await deleteSource(actor, input.sourceId);
    revalidatePath(`/projects/${input.projectId}/sources`);
    return { ok: true };
  },
});

export const redigestSourceAction = defineAction({
  name: "engine.source.redigest",
  permission: "engine.run",
  input: z.object({ sourceId: uuid }),
  handler: async ({ actor, input }) => {
    const run = await redigestSource(actor, input.sourceId);
    return { runId: run.id };
  },
});

/** Mint a 60-second download link on click (never rendered into the page). */
export const sourceDownloadUrlAction = defineAction({
  name: "engine.source.download",
  permission: ["projects.read", "projects.manage"],
  allowReadOnly: true,
  input: z.object({ sourceId: uuid }),
  handler: async ({ actor, input }) => {
    const { source } = await getSource(actor, input.sourceId);
    if (!source.fileId) throw new DomainError("This source has no file to download.");
    return { url: await createFileUrl(actor, source.fileId) };
  },
});

export const sendChatAction = defineAction({
  name: "engine.chat.send",
  permission: "engine.run",
  input: z.object({ projectId: uuid, content: z.string().trim().min(1, "Write a message first").max(8000) }),
  handler: async ({ actor, input }) => sendChatMessage(actor, input.projectId, input.content),
});

export const stopChatAction = defineAction({
  name: "engine.chat.stop",
  permission: "engine.run",
  input: z.object({ projectId: uuid }),
  handler: async ({ actor, input }) => {
    await stopChatReply(actor, input.projectId);
    return { ok: true };
  },
});

export const startIntakeBriefAction = defineAction({
  name: "engine.brief.start",
  permission: "engine.run",
  input: z.object({ projectId: uuid }),
  handler: async ({ actor, input }) => {
    const run = await startIntakeBrief(actor, input.projectId);
    revalidatePath(`/projects/${input.projectId}`);
    return { runId: run.id };
  },
});

export const cancelRunAction = defineAction({
  name: "engine.run.cancel",
  permission: "engine.run",
  input: z.object({ runId: uuid }),
  handler: async ({ actor, input }) => {
    await cancelRun(actor, input.runId);
    const { run } = await getRunForActor(actor, input.runId);
    revalidatePath(`/projects/${run.projectId}/runs/${input.runId}`);
    return { ok: true };
  },
});

export const resumeRunAction = defineAction({
  name: "engine.run.resume",
  permission: "engine.run",
  input: z.object({ runId: uuid }),
  handler: async ({ actor, input }) => {
    await resumeRun(actor, input.runId);
    const { run } = await getRunForActor(actor, input.runId);
    revalidatePath(`/projects/${run.projectId}/runs/${input.runId}`);
    return { ok: true };
  },
});
