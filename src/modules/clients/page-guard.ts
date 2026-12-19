import "server-only";
import { notFound } from "next/navigation";
import { isAppError } from "@/platform/errors";

/**
 * Project pages render in parallel with `projects/[id]/layout.tsx`, so each page must turn
 * "no such project / no access" into a 404 itself instead of throwing (which would log a
 * server error even though the layout already shows the 404).
 */
export async function projectOr404<T>(projectId: string, load: () => Promise<T>): Promise<T> {
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) notFound();
  try {
    return await load();
  } catch (err) {
    if (isAppError(err) && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }
}
