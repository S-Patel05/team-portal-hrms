import type { ReactNode } from "react";
import type { Actor } from "@/platform/authz/actor";
import { can } from "@/platform/authz";
import { logger } from "@/platform/logger";
import { getMyDay } from "./service";
import { clockStateKey, toClockStateDTO } from "./dto";
import { ClockPill } from "./components/clock-pill";
import { getMyPresence, toPresenceDTO } from "@/modules/presence/service";

/**
 * Module "attendance" top-bar slot (Owner: ATTENDANCE): one-click clock in / clock out with
 * a live worked-time counter; breaks and work mode in its menu (ATT-01).
 */
async function AttendanceHeaderSlot({ actor }: { actor: Actor }): Promise<ReactNode> {
  if (!can(actor, "attendance.self")) return null;
  const state = await getMyDay(actor)
    .then((day) => toClockStateDTO(day, actor.employeeId, actor.readOnly))
    .catch((err: unknown) => {
      logger.error({ err }, "attendance header slot failed");
      return null;
    });
  if (!state) return null;
  // The presence status rides in this control's menu (DIRECTION-V2 §6.4: one status / clock control).
  const presence = can(actor, "presence.self")
    ? await getMyPresence(actor)
        .then(toPresenceDTO)
        .catch((err: unknown) => {
          logger.error({ err }, "attendance header slot: presence failed");
          return null;
        })
    : null;
  return <ClockPill key={clockStateKey(state)} initial={state} presence={presence ? { initial: presence, readOnly: actor.readOnly } : null} />;
}

export const HeaderSlot: ((props: { actor: Actor }) => Promise<ReactNode> | ReactNode) | null = AttendanceHeaderSlot;
