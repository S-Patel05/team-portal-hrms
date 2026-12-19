"use client";

/**
 * Live presence for client components (PRES-04). One shared store per tab: components
 * register the employee ids they show; a realtime `presence.changed` event (or the 30 s
 * poll fallback) refetches just the affected ids from `/api/presence` in one batched,
 * authorized request. Manual statuses also revert locally at their expiry instant.
 *
 *   const p = usePresence(employeeId, initialDTO);   // PresenceDTO | null
 */
import { useEffect, useSyncExternalStore } from "react";
import { useRealtime } from "@/platform/realtime/client";
import type { PresenceDTO } from "../statuses";

type Listener = () => void;

const cache = new Map<string, PresenceDTO>();
const watchers = new Map<string, number>();
const listeners = new Set<Listener>();
let pending = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
const expiryTimers = new Map<string, ReturnType<typeof setTimeout>>();

function emit() {
  listeners.forEach((l) => l());
}

function scheduleExpiry(p: PresenceDTO) {
  const prev = expiryTimers.get(p.employeeId);
  if (prev) clearTimeout(prev);
  if (!p.expiresAt) return;
  const ms = new Date(p.expiresAt).getTime() - Date.now();
  if (ms <= 0 || ms > 2 ** 31 - 1) return;
  expiryTimers.set(p.employeeId, setTimeout(() => request([p.employeeId]), ms + 1500));
}

export function seedPresence(list: readonly PresenceDTO[]) {
  let changed = false;
  for (const p of list) {
    const cur = cache.get(p.employeeId);
    if (!cur || cur.status !== p.status || cur.message !== p.message || cur.expiresAt !== p.expiresAt) {
      cache.set(p.employeeId, p);
      scheduleExpiry(p);
      changed = true;
    }
  }
  if (changed) emit();
}

function request(ids: readonly string[]) {
  for (const id of ids) pending.add(id);
  if (timer) return;
  timer = setTimeout(async () => {
    timer = null;
    const batch = [...pending];
    pending = new Set();
    for (let i = 0; i < batch.length; i += 200) {
      const chunk = batch.slice(i, i + 200);
      try {
        const res = await fetch(`/api/presence?ids=${chunk.join(",")}`, { cache: "no-store" });
        if (!res.ok) continue;
        const json = (await res.json()) as { presence: PresenceDTO[] };
        seedPresence(json.presence);
      } catch {
        /* offline: keep last known */
      }
    }
  }, 120);
}

function subscribe(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function refreshPresence(ids?: readonly string[]) {
  request(ids ?? [...watchers.keys()]);
}

/** Live presence for one employee. Pass the server-rendered value as `initial`. */
export function usePresence(employeeId: string, initial?: PresenceDTO | null): PresenceDTO | null {
  useEffect(() => {
    if (initial) seedPresence([initial]);
  }, [initial]);
  useEffect(() => {
    watchers.set(employeeId, (watchers.get(employeeId) ?? 0) + 1);
    return () => {
      const n = (watchers.get(employeeId) ?? 1) - 1;
      if (n <= 0) watchers.delete(employeeId);
      else watchers.set(employeeId, n);
    };
  }, [employeeId]);
  useRealtime(
    (e) => e.channel === "presence" && e.data.type === "presence.changed" && e.data.employeeId === employeeId,
    () => request([employeeId]),
    () => request([employeeId]),
  );
  return useSyncExternalStore(
    subscribe,
    () => cache.get(employeeId) ?? initial ?? null,
    () => initial ?? null,
  );
}
