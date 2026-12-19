import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { assertWritable } from "@/platform/authz/policy";
import { DomainError } from "@/platform/errors";
import type { Actor } from "@/platform/authz/actor";
import { tourProgress } from "./schema";
import { TOUR_IDS } from "./tours";
import type { TourProgressMap, TourStatus } from "./types";

/**
 * Tour progress (launch): one row per person per tour, so a tour resumes where the person left it
 * on any device and is never offered again once done or declined. Self only: every query is keyed
 * by the actor's own employee id, so no permission is needed and nobody else can read it. "View as"
 * sessions read the target's progress but never write it.
 */
export const TOUR_STATUSES = ["active", "paused", "done", "dismissed"] as const satisfies readonly TourStatus[];

export async function getMyTourProgress(actor: Actor): Promise<TourProgressMap> {
  const rows = await db
    .select({ tourId: tourProgress.tourId, status: tourProgress.status, step: tourProgress.step, updatedAt: tourProgress.updatedAt })
    .from(tourProgress)
    .where(eq(tourProgress.employeeId, actor.employeeId));
  const out: TourProgressMap = {};
  for (const r of rows) {
    if (!(TOUR_STATUSES as readonly string[]).includes(r.status)) continue;
    out[r.tourId] = { status: r.status as TourStatus, step: r.step, updatedAt: r.updatedAt.toISOString() };
  }
  return out;
}

export async function saveMyTourProgress(actor: Actor, input: { tourId: string; status: TourStatus; step: number }): Promise<void> {
  assertWritable(actor);
  if (!TOUR_IDS.includes(input.tourId)) throw new DomainError("That tour does not exist.");
  const step = Math.max(0, Math.min(200, Math.trunc(input.step)));
  const now = new Date();
  await db
    .insert(tourProgress)
    .values({ employeeId: actor.employeeId, tourId: input.tourId, status: input.status, step, updatedAt: now })
    .onConflictDoUpdate({ target: [tourProgress.employeeId, tourProgress.tourId], set: { status: input.status, step, updatedAt: now } });
}

/** "Show the tours again": forget every tour for the actor (offers come back on their pages). */
export async function resetMyTours(actor: Actor): Promise<void> {
  assertWritable(actor);
  await db.delete(tourProgress).where(eq(tourProgress.employeeId, actor.employeeId));
}
