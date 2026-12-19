"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronRight, Laptop, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { DateTimeText } from "@/components/shell/date-time-text";
import { StatusBadge } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";
import { disconnectAllDevicesAction, disconnectDeviceAction } from "../actions";

export interface DeviceItem {
  id: string;
  deviceLabel: string;
  kindLabel: string;
  scopeLines: string[];
  connectedAt: string;
  lastUsedAt: string | null;
  lastIp: string | null;
  state: "active" | "idle" | "revoked";
  revokedAt: string | null;
  revokedReason: string | null;
  owner?: { employeeId: string; name: string };
  /** False: shown, but only a Super Admin may disconnect it (a Super Admin's browser). */
  canDisconnect: boolean;
}

const STATE = {
  active: { tone: "success", word: "Connected" },
  idle: { tone: "warning", word: "Not used for 30 days" },
  revoked: { tone: "muted", word: "Disconnected" },
} as const;

/**
 * Connected browsers (EXT-02): one row per the Chrome extension connection with when it was
 * connected and last used, what it can do, and Disconnect. Used for the person's own Settings
 * page, the People record (admin) and the company-wide admin list (`showOwner`).
 */
export function DeviceList({
  items,
  timeZone,
  mode,
  employeeId,
  showOwner,
}: {
  items: DeviceItem[];
  timeZone: string;
  /** "self": your own browsers; "admin": someone else's (People team). */
  mode: "self" | "admin";
  /** The person whose browsers these are ("Disconnect all"); omit on the company-wide list. */
  employeeId?: string;
  showOwner?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const live = items.filter((d) => d.state !== "revoked");
  const past = items.filter((d) => d.state === "revoked");

  const disconnect = async (d: DeviceItem) => {
    setBusy(d.id);
    try {
      const r = await disconnectDeviceAction({ id: d.id, employeeId: d.owner?.employeeId ?? employeeId });
      if (!r.ok) {
        toast.error(r.error.message);
        return false;
      }
      toast.success(`${d.deviceLabel} is disconnected. It stops working right away.`);
      router.refresh();
    } finally {
      setBusy(null);
    }
  };

  const disconnectAll = async () => {
    if (!employeeId) return;
    setBusy("all");
    try {
      const r = await disconnectAllDevicesAction({ employeeId });
      if (!r.ok) {
        toast.error(r.error.message);
        return false;
      }
      toast.success(r.data.disconnected === 1 ? "1 browser disconnected." : `${r.data.disconnected} browsers disconnected.`);
      router.refresh();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      {live.length > 1 && employeeId && live.every((d) => d.canDisconnect) && (
        <div className="mb-2 flex justify-end">
          <ConfirmDialog
            trigger={
              <Button variant="outline" size="sm" aria-disabled={busy !== null || undefined}>
                <Unplug data-icon="inline-start" aria-hidden />
                Disconnect all
              </Button>
            }
            title={mode === "self" ? "Disconnect all your browsers?" : "Disconnect all of these browsers?"}
            description="The Chrome extension stops working in each of them right away. Each can be connected again from the extension."
            confirmLabel="Disconnect all"
            destructive
            onConfirm={disconnectAll}
          />
        </div>
      )}
      {live.length > 0 && (
        <ul className="ledger" aria-label="Connected browsers">
          {live.map((d) => (
            <DeviceRow
              key={d.id}
              d={d}
              timeZone={timeZone}
              mode={mode}
              showOwner={showOwner}
              busy={busy === d.id || busy === "all"}
              onDisconnect={d.canDisconnect ? () => disconnect(d) : undefined}
            />
          ))}
        </ul>
      )}
      {past.length > 0 && (
        <details className={cn("group/past", live.length > 0 && "mt-4")}>
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-xs py-1 text-cell font-medium text-ink-muted fine:hover:text-ink [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 shrink-0 transition-transform duration-(--dur-ui) ease-out group-open/past:rotate-90" aria-hidden />
            Recently disconnected ({past.length})
          </summary>
          <ul className="ledger mt-1" aria-label="Recently disconnected browsers">
            {past.map((d) => (
              <DeviceRow key={d.id} d={d} timeZone={timeZone} mode={mode} showOwner={showOwner} busy={false} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function DeviceRow({
  d,
  timeZone,
  mode,
  showOwner,
  busy,
  onDisconnect,
}: {
  d: DeviceItem;
  timeZone: string;
  mode: "self" | "admin";
  showOwner?: boolean;
  busy: boolean;
  onDisconnect?: () => Promise<boolean | void>;
}) {
  const s = STATE[d.state];
  return (
    <li className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 gap-3">
        <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-slab-2 text-ink-muted">
          <Laptop className="size-[1.125rem]" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-ui font-semibold text-ink">{d.deviceLabel}</span>
            <StatusBadge tone={s.tone} size="sm">
              {s.word}
            </StatusBadge>
          </p>
          {showOwner && d.owner && (
            <p className="mt-0.5 text-cell text-ink">
              <Link href={`/people/${d.owner.employeeId}?tab=access`} className="rounded-xs underline decoration-line-strong underline-offset-[0.2em] fine:hover:decoration-ink">
                {d.owner.name}
              </Link>
            </p>
          )}
          <p className="mt-0.5 text-cell text-ink-muted">
            {d.kindLabel} · connected <DateTimeText value={d.connectedAt} timeZone={timeZone} format="date" />
            {d.state === "revoked" ? (
              <>
                {" "}
                · disconnected <DateTimeText value={d.revokedAt} timeZone={timeZone} format="relative" />
              </>
            ) : (
              <>
                {" "}
                · last used {d.lastUsedAt ? <DateTimeText value={d.lastUsedAt} timeZone={timeZone} format="relative" /> : "never"}
              </>
            )}
          </p>
          {d.state === "revoked" && d.revokedReason && <p className="mt-0.5 text-cell text-ink-muted">{d.revokedReason}</p>}
          {d.state === "idle" && <p className="mt-0.5 text-cell text-ink-muted">It has to connect again before it works.</p>}
          {d.lastIp && d.state !== "revoked" && <p className="mt-0.5 text-2xs text-ink-subtle">Last address {d.lastIp}</p>}
          {d.scopeLines.length > 0 && d.state !== "revoked" && (
            <details className="group/scopes mt-1.5">
              <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-xs text-cell font-medium text-signal-text fine:hover:underline [&::-webkit-details-marker]:hidden">
                <ChevronRight className="size-4 shrink-0 transition-transform duration-(--dur-ui) ease-out group-open/scopes:rotate-90" aria-hidden />
                What it can do
              </summary>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-cell text-ink">
                {d.scopeLines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>
      {!onDisconnect && d.state !== "revoked" && (
        <p className="shrink-0 self-start text-cell text-ink-muted sm:max-w-[14rem] sm:text-right">Only a Super Admin can disconnect this browser.</p>
      )}
      {onDisconnect && (
        <ConfirmDialog
          trigger={
            <Button variant="outline" size="sm" className="shrink-0 self-start" aria-disabled={busy || undefined} aria-label={`Disconnect ${d.deviceLabel}${d.owner ? ` of ${d.owner.name}` : ""}`}>
              Disconnect
            </Button>
          }
          title={`Disconnect ${d.deviceLabel}?`}
          description={
            mode === "self"
              ? "The Chrome extension stops working in that browser right away. You can connect it again from the extension."
              : "The Chrome extension stops working in that browser right away. The person can connect it again from the extension; this is recorded in the audit log."
          }
          confirmLabel="Disconnect"
          destructive
          onConfirm={onDisconnect}
        />
      )}
    </li>
  );
}
