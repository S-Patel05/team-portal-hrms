import "server-only";
import type { Actor } from "@/platform/authz/actor";
import { REVOKE_REASON_LABELS, type DeviceView } from "../service";
import type { DeviceItem } from "./device-list";

/**
 * Serialize service rows for the client list (dates as ISO strings, reasons as words). `viewer`
 * decides whether Disconnect is offered: always for your own browsers; for someone else's, never
 * on a Super Admin's unless you are one (the server enforces the same line).
 */
export function toDeviceItems(rows: DeviceView[], viewer: Actor): DeviceItem[] {
  return rows.map((d) => ({
    id: d.id,
    deviceLabel: d.deviceLabel,
    kindLabel: d.kindLabel,
    scopeLines: d.scopeLines,
    connectedAt: d.connectedAt.toISOString(),
    lastUsedAt: d.lastUsedAt ? d.lastUsedAt.toISOString() : null,
    lastIp: d.lastIp,
    state: d.state,
    revokedAt: d.revokedAt ? d.revokedAt.toISOString() : null,
    revokedReason: d.revokeReason
      ? `${REVOKE_REASON_LABELS[d.revokeReason]}${d.revokedByName && (d.revokeReason === "admin" || d.revokeReason === "user") ? ` (${d.revokedByName})` : ""}.`
      : null,
    ...(d.owner ? { owner: d.owner } : {}),
    canDisconnect: d.state !== "revoked" && (d.ownerEmployeeId === viewer.employeeId || !d.ownerIsSuperAdmin || viewer.role === "super_admin"),
  }));
}
