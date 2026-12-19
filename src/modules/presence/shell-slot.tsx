import type { ReactNode } from "react";
import type { Actor } from "@/platform/authz/actor";
import { can } from "@/platform/authz";
import { logger } from "@/platform/logger";
import { getMyPresence, toPresenceDTO } from "./service";
import { HeaderPresenceControl } from "./components/presence-control";

/**
 * Module "presence" top-bar slot (Owner: ATTENDANCE): the actor's presence pill with the
 * status picker (PRES-01/02). Updates live from realtime events.
 */
async function PresenceHeaderSlot({ actor }: { actor: Actor }): Promise<ReactNode> {
  if (!can(actor, "presence.self")) return null;
  // People who clock in get their status inside the attendance control (one control, DIRECTION-V2 §6.4).
  if (can(actor, "attendance.self")) return null;
  const p = await getMyPresence(actor)
    .then(toPresenceDTO)
    .catch((err: unknown) => {
      logger.error({ err }, "presence header slot failed");
      return null;
    });
  if (!p) return null;
  return <HeaderPresenceControl initial={p} readOnly={actor.readOnly} />;
}

export const HeaderSlot: ((props: { actor: Actor }) => Promise<ReactNode> | ReactNode) | null = PresenceHeaderSlot;
