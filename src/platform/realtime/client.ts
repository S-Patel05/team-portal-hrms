"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

export interface RealtimeEvent {
  channel: string;
  data: { type: string } & Record<string, unknown>;
}

/** idle: nothing subscribed yet · connecting · live: SSE open · polling: SSE down, polling fallback. */
export type RealtimeStatus = "idle" | "connecting" | "live" | "polling";

type Handler = (event: RealtimeEvent) => void;

const POLL_MS = 20_000;
const RECONNECT_MIN_MS = 2_000;
const RECONNECT_MAX_MS = 60_000;

/**
 * One shared EventSource per tab (to /api/realtime), multiplexed to hooks. When SSE is
 * unavailable it degrades to calling `onPoll` on an interval (polling fallback behind the same
 * interface) and keeps trying to reconnect with backoff (and at once when the network comes back
 * or the tab becomes visible). After an outage every poller runs once, so lists that missed
 * events while disconnected catch up. The state is mirrored on `<html data-realtime>` for
 * diagnostics and the end-to-end check (scripts/realtime-e2e.ts).
 */
class RealtimeClient {
  private source: EventSource | null = null;
  private handlers = new Set<Handler>();
  private pollers = new Set<() => void>();
  private statusListeners = new Set<() => void>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectMs = RECONNECT_MIN_MS;
  private failures = 0;
  private missedEvents = false;
  private wired = false;
  status: RealtimeStatus = "idle";

  private setStatus(s: RealtimeStatus) {
    if (this.status === s) return;
    this.status = s;
    document.documentElement.dataset.realtime = s;
    this.statusListeners.forEach((l) => l());
  }

  private wireWindow() {
    if (this.wired) return;
    this.wired = true;
    const retryNow = () => {
      if (this.source || this.handlers.size === 0) return;
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      this.reconnectMs = RECONNECT_MIN_MS;
      this.ensure();
    };
    window.addEventListener("online", retryNow);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") retryNow();
    });
  }

  private ensure() {
    if (typeof window === "undefined" || this.source) return;
    this.wireWindow();
    if (!("EventSource" in window)) {
      this.setStatus("polling");
      this.startPolling();
      return;
    }
    if (this.status === "idle") this.setStatus("connecting");
    const es = new EventSource("/api/realtime");
    this.source = es;
    es.addEventListener("message", (e) => {
      try {
        const msg = JSON.parse((e as MessageEvent).data) as RealtimeEvent;
        this.handlers.forEach((h) => h(msg));
        // Full reload on purpose: the session/actor changed, so every cached RSC payload is stale.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        if (msg.data?.type === "session.revoked") window.location.assign("/sign-in?reason=signed_out");
      } catch {
        /* ignore malformed */
      }
    });
    es.addEventListener("ready", (e) => {
      this.failures = 0;
      this.reconnectMs = RECONNECT_MIN_MS;
      let live = false;
      try {
        live = (JSON.parse((e as MessageEvent).data) as { live: boolean }).live;
      } catch {
        /* treat as not live */
      }
      if (live) {
        this.stopPolling();
        this.setStatus("live");
        if (this.missedEvents) {
          this.missedEvents = false;
          this.pollers.forEach((p) => p());
        }
      } else {
        this.setStatus("polling");
        this.startPolling();
      }
    });
    es.onerror = () => {
      this.failures += 1;
      this.missedEvents = true;
      this.setStatus("polling");
      this.startPolling();
      // The browser retries on its own while CONNECTING; a CLOSED source (401, network refused
      // repeatedly) or a long run of failures gets a fresh EventSource with backoff instead.
      if (es.readyState === EventSource.CLOSED || this.failures > 5) {
        es.close();
        if (this.source === es) this.source = null;
        this.scheduleReconnect();
      }
    };
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || this.handlers.size === 0) return;
    const wait = this.reconnectMs + Math.round(Math.random() * 500);
    this.reconnectMs = Math.min(this.reconnectMs * 2, RECONNECT_MAX_MS);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.failures = 0;
      this.ensure();
    }, wait);
  }

  private startPolling() {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => this.pollers.forEach((p) => p()), POLL_MS);
  }
  private stopPolling() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  subscribe(handler: Handler, onPoll?: () => void) {
    this.handlers.add(handler);
    if (onPoll) this.pollers.add(onPoll);
    this.ensure();
    return () => {
      this.handlers.delete(handler);
      if (onPoll) this.pollers.delete(onPoll);
    };
  }

  onStatus(listener: () => void) {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }
}

const client = typeof window !== "undefined" ? new RealtimeClient() : null;

/**
 * Subscribe to realtime events. `filter` selects events (by channel prefix or type);
 * `onEvent` typically invalidates a TanStack Query key; `onPoll` is the polling fallback.
 * For "refresh this list when something changes", prefer `useLiveList` (./live.ts).
 */
export function useRealtime(
  filter: (e: RealtimeEvent) => boolean,
  onEvent: (e: RealtimeEvent) => void,
  onPoll?: () => void,
) {
  const ref = useRef({ filter, onEvent, onPoll });
  useEffect(() => {
    ref.current = { filter, onEvent, onPoll };
  });
  useEffect(() => {
    if (!client) return;
    return client.subscribe(
      (e) => {
        if (ref.current.filter(e)) ref.current.onEvent(e);
      },
      () => ref.current.onPoll?.(),
    );
  }, []);
}

/** The tab's connection state, for a "Live" / "Reconnecting…" indicator. */
export function useRealtimeStatus(): RealtimeStatus {
  return useSyncExternalStore(
    (cb) => client?.onStatus(cb) ?? (() => undefined),
    () => client?.status ?? "idle",
    () => "idle",
  );
}
