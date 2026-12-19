import "server-only";
import type { StatusView } from "@/contracts/ext";
import { clearStatus, getMyPresence, setStatus, type PresenceView } from "@/modules/presence/service";
import { EXPIRY_LABELS, EXPIRY_PRESETS, SETTABLE_STATUSES, STATUS_META, describeExpiry } from "@/modules/presence/statuses";
import type { Actor } from "@/platform/authz/actor";
import type { ExtHandlers } from "../types";

const SET_BY: Record<PresenceView["source"], StatusView["setBy"]> = { manual: "you", attendance: "clock", leave: "leave", system: "system" };

/** The person's effective status in the contract's shape (EXT-03). */
export function statusViewOf(p: PresenceView, now: Date = new Date()): StatusView {
  const meta = STATUS_META[p.status];
  return {
    status: p.status,
    label: meta.label,
    tone: meta.tone,
    message: p.message,
    expiresAt: p.expiresAt ? p.expiresAt.toISOString() : null,
    expiresText: describeExpiry(p.expiresAt, now, p.timezone),
    setBy: SET_BY[p.source],
    since: p.since ? p.since.toISOString() : null,
  };
}

function statusResponse(p: PresenceView) {
  return {
    current: statusViewOf(p),
    options: SETTABLE_STATUSES.map((value) => ({ value, label: STATUS_META[value].label, hint: STATUS_META[value].hint, tone: STATUS_META[value].tone })),
    expiryOptions: EXPIRY_PRESETS.map((value) => ({ value, label: EXPIRY_LABELS[value] })),
  };
}

export async function myStatus(actor: Actor): Promise<StatusView> {
  return statusViewOf(await getMyPresence(actor));
}

export const statusHandlers: Pick<ExtHandlers, "statusGet" | "statusSet" | "statusClear"> = {
  async statusGet({ actor }) {
    return statusResponse(await getMyPresence(actor));
  },
  async statusSet({ actor, body }) {
    const p = await setStatus(actor, { status: body.status, message: body.message ?? null, expiry: body.expiry, untilTime: body.untilTime ?? null });
    return statusResponse(p);
  },
  async statusClear({ actor }) {
    return statusResponse(await clearStatus(actor));
  },
};
