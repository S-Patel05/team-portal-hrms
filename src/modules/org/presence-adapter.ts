import "server-only";
import * as presenceModule from "@/modules/presence/service";
import { STATUS_META, type PresenceStatusValue } from "@/modules/presence/statuses";
import { logger } from "@/platform/logger";
import type { Actor } from "@/platform/authz/actor";

/**
 * Directory presence slot (ORG-04). Presence is owned by the ATTENDANCE agent's `presence`
 * module; PEOPLE reads it through whichever small batch reader that module exports, and
 * renders gracefully without it. Accepted reader names (first found wins), all called as
 * `fn(actor, employeeIds)`:
 *   getPresenceForEmployees · presenceForEmployees · getPresenceMap · listPresenceFor · listPresence
 * Accepted return shapes: Map<id, view>, Record<id, view>, or an array of views with `employeeId`.
 * A view needs `status` (string); `label`, `message`, `expiresAt`/`until` are optional.
 */
export type PresenceTone = "available" | "busy" | "away" | "offline";

export interface PresenceView {
  status: string;
  label: string;
  tone: PresenceTone;
  message: string | null;
  until: string | null;
}

const READERS = ["getPresenceForEmployees", "presenceForEmployees", "getPresenceMap", "listPresenceFor", "listPresence"];

type Reader = (actor: Actor, ids: string[]) => Promise<unknown> | unknown;

function findReader(): Reader | null {
  const mod = presenceModule as unknown as Record<string, unknown>;
  for (const name of READERS) {
    if (typeof mod[name] === "function") return mod[name] as Reader;
  }
  return null;
}

export function toneForPresence(status: string): PresenceTone {
  const s = status.toLowerCase();
  if (/(off|leave|offline|unavailable)/.test(s)) return "offline";
  if (/(meeting|focus|dnd|do_not_disturb|busy)/.test(s)) return "busy";
  if (/(away|break|lunch|prayer|brb)/.test(s)) return "away";
  if (/(available|online|working|active)/.test(s)) return "available";
  return "offline";
}

function humanize(s: string) {
  return s.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

function normalize(raw: unknown): PresenceView | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const status = typeof r.status === "string" ? r.status : typeof r.effectiveStatus === "string" ? r.effectiveStatus : null;
  if (!status) return null;
  const meta = (STATUS_META as Partial<Record<string, (typeof STATUS_META)[PresenceStatusValue]>>)[status];
  const label = typeof r.label === "string" ? r.label : (meta?.label ?? humanize(status));
  const message = typeof r.message === "string" && r.message.trim() ? r.message : null;
  const untilRaw = r.until ?? r.expiresAt ?? null;
  const until = untilRaw instanceof Date ? untilRaw.toISOString() : typeof untilRaw === "string" ? untilRaw : null;
  const tone = typeof r.tone === "string" && ["available", "busy", "away", "offline"].includes(r.tone) ? (r.tone as PresenceTone) : (meta?.tone ?? toneForPresence(status));
  return { status, label, tone, message, until };
}

/** Whether a presence reader is wired (the directory shows a quiet hint otherwise). */
export function presenceAvailable(): boolean {
  return findReader() !== null;
}

export async function presenceFor(actor: Actor, employeeIds: string[]): Promise<Map<string, PresenceView>> {
  const out = new Map<string, PresenceView>();
  const reader = findReader();
  if (!reader || employeeIds.length === 0) return out;
  try {
    const result = await reader(actor, employeeIds);
    if (result instanceof Map) {
      for (const [id, v] of result) {
        const n = normalize(v);
        if (n) out.set(String(id), n);
      }
    } else if (Array.isArray(result)) {
      for (const v of result) {
        const id = (v as Record<string, unknown>)?.employeeId;
        const n = normalize(v);
        if (typeof id === "string" && n) out.set(id, n);
      }
    } else if (result && typeof result === "object") {
      for (const [id, v] of Object.entries(result as Record<string, unknown>)) {
        const n = normalize(v);
        if (n) out.set(id, n);
      }
    }
  } catch (err) {
    logger.warn({ err }, "presence reader failed; directory renders without presence");
  }
  return out;
}
