import "server-only";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/platform/db/client";
import type { Actor } from "@/platform/authz/actor";
import { logger } from "@/platform/logger";
import * as specs from "@/modules/specs/service";
import { genProjectState, genQuestions } from "../schema";

/**
 * Answers recorded in the generated spec's own open-question register (SPECS UI) flow back
 * into the generation register before anything reads it, so both stay one register. Only
 * open → answered/assumed is mirrored; an answer recorded in the spec cannot back a
 * client-stated requirement (who said it is unknown), so it is stored as a team answer.
 */
export async function pullSpecAnswers(actor: Actor, projectId: string): Promise<number> {
  const [state] = await db.select({ docId: genProjectState.specDocumentId }).from(genProjectState).where(eq(genProjectState.projectId, projectId));
  if (!state?.docId) return 0;
  let blocks;
  try {
    blocks = (await specs.loadSpec(actor, state.docId)).blocks;
  } catch (err) {
    logger.debug({ err, projectId }, "spec register not readable for sync");
    return 0;
  }
  const byId = new Map(blocks.filter((b) => b.type === "open_question").map((b) => [b.id, b]));
  const qs = await db.select().from(genQuestions).where(and(eq(genQuestions.projectId, projectId), eq(genQuestions.status, "open"), isNotNull(genQuestions.specBlockId)));
  let n = 0;
  for (const q of qs) {
    const b = byId.get(q.specBlockId!);
    if (!b || b.type !== "open_question" || b.status === "open" || !b.answer.trim()) continue;
    await db
      .update(genQuestions)
      .set({ status: b.status, answer: b.answer, answeredByKind: "team", answeredByName: b.owner || "Recorded in the specification", answerChannel: "Specification open-question register", answeredAt: new Date() })
      .where(and(eq(genQuestions.id, q.id), eq(genQuestions.status, "open")));
    n += 1;
  }
  return n;
}
