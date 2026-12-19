import "server-only";
import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { authorize } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { clients, projects } from "@/modules/clients/schema";
import { projectVisibilityWhere } from "@/modules/clients/service";
import { engineRuns, engineSources } from "./schema";

/**
 * Engine module public API. Sources: `./sources`; chat: `./chat`; run ledger: `./runs`
 * (+ worker-side `./runner`, kinds under `./kinds`). This file holds cross-cutting reads
 * such as the manager pipeline summary (PLAT-08 engine view).
 */
export { assertProjectAccess } from "@/modules/clients/service";
export { createRun, emitRunEvent, listRuns, getRunDetail } from "./runs";
export { listSources, getSource, latestIntakeBrief } from "./sources";

export async function pipelineSummary(actor: Actor) {
  authorize(actor, "projects.manage");
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);
  const [byStage, active, recentSources, failures] = await Promise.all([
    db
      .select({ status: projects.status, n: sql<number>`count(*)::int` })
      .from(projects)
      .where(and(isNull(projects.archivedAt), projectVisibilityWhere(actor)))
      .groupBy(projects.status),
    db
      .select({
        id: engineRuns.id,
        title: engineRuns.title,
        status: engineRuns.status,
        progress: engineRuns.progress,
        currentStep: engineRuns.currentStep,
        projectId: engineRuns.projectId,
        projectName: projects.name,
      })
      .from(engineRuns)
      .innerJoin(projects, eq(projects.id, engineRuns.projectId))
      .where(and(inArray(engineRuns.status, ["queued", "running"]), sql`${engineRuns.kind} <> 'chat_reply'`))
      .orderBy(desc(engineRuns.createdAt))
      .limit(5),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(engineSources)
      .where(and(gte(engineSources.createdAt, weekAgo), isNull(engineSources.deletedAt))),
    db
      .select({ id: engineRuns.id, title: engineRuns.title, status: engineRuns.status, projectId: engineRuns.projectId, projectName: projects.name, clientName: clients.name })
      .from(engineRuns)
      .innerJoin(projects, eq(projects.id, engineRuns.projectId))
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .where(and(inArray(engineRuns.status, ["failed", "stopped_budget"]), gte(engineRuns.createdAt, weekAgo)))
      .orderBy(desc(engineRuns.createdAt))
      .limit(3),
  ]);
  return { byStage, active, sourcesThisWeek: recentSources[0]?.n ?? 0, failures };
}
