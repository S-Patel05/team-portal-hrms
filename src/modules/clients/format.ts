/**
 * Client-safe display helpers for clients and projects (DIRECTION-V3 §10 Formats): dates read as
 * "Thu 15 Oct" in lists (with the year only when it is not this year), and deadlines carry their
 * meaning in words ("Due in 12 days", "3 days late"). Pure: no data access.
 */
import { fmtListDay } from "@/platform/time/display";
import type { ProjectStatus } from "./schema";

/** "Thu 15 Oct", or "Thu 15 Oct 2027" when the year differs from `now`'s. `day` is an ISO date. */
export function fmtProjectDay(day: string, now: Date = new Date()): string {
  const at = `${day}T12:00:00Z`;
  const base = fmtListDay(at, "UTC");
  return day.slice(0, 4) === String(now.getUTCFullYear()) ? base : `${base} ${day.slice(0, 4)}`;
}

export type DueRisk = "late" | "soon" | null;

/** Days from today (UTC) to the deadline; negative when it has passed. */
export function daysUntil(day: string, now: Date = new Date()): number {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((Date.parse(`${day}T00:00:00Z`) - today) / 86_400_000);
}

/** Late (red), due within 14 days (golden), otherwise none. Finished or delivering work has no risk. */
export function dueRisk(day: string | null, status: ProjectStatus, now: Date = new Date()): DueRisk {
  if (!day || status === "closed" || status === "delivery" || status === "on_hold") return null;
  const d = daysUntil(day, now);
  return d < 0 ? "late" : d <= 14 ? "soon" : null;
}

/** "Due today", "Due tomorrow", "Due in 12 days", "3 days late". */
export function dueWords(day: string, now: Date = new Date()): string {
  const d = daysUntil(day, now);
  if (d === 0) return "Due today";
  if (d === 1) return "Due tomorrow";
  if (d > 1) return `Due in ${d} days`;
  return `${-d} ${d === -1 ? "day" : "days"} late`;
}
