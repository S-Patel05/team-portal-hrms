import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { isAppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import type { Actor } from "@/platform/authz/actor";
import * as svc from "../service";

/** Map service NotFound (and malformed ids) to the 404 page; rethrow everything else. */
export async function orNotFound<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if (isAppError(e) && (e.code === "NOT_FOUND" || e.code === "FORBIDDEN")) notFound();
    throw e;
  }
}

/** Per-request memoized loaders shared by the document layout and its pages. */
export const loadDocContext = cache(async (actor: Actor, projectId: string, documentId: string) => {
  if (!isUuid(documentId) || !isUuid(projectId)) notFound();
  const spec = await orNotFound(svc.loadSpec(actor, documentId));
  if (spec.document.projectId !== projectId) redirect(`/projects/${spec.document.projectId}/specs/${documentId}`);
  return spec;
});

export const loadVersions = cache(async (actor: Actor, documentId: string) => orNotFound(svc.listVersions(actor, documentId)));
