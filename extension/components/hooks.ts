import { useEffect, useState } from "react";
import { QueryClient } from "@tanstack/react-query";
import type { WxtStorageItem } from "wxt/utils/storage";
import { isApiError } from "@/lib/errors";
import { authProblemItem, connectionItem, pendingConnectItem, type AuthProblem, type Connection, type PendingConnect } from "@/lib/storage";

/**
 * networkMode "always": TanStack's default ("online") pauses every query and mutation while the
 * browser reports offline and fires them on reconnect. For a clock-in that means the server
 * stamps the reconnect time (hours later after a laptop sleep), with no message meanwhile. Here a
 * request either goes out now or fails now with ApiError("offline") and the usual toast.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: "always",
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      retry: (count, err) => {
        if (isApiError(err) && (err.disconnects || err.code === "not_connected" || err.status === 403 || err.status === 404 || err.status === 422)) return false;
        return count < 2;
      },
    },
    mutations: { retry: false, networkMode: "always" },
  },
});

/** A WXT storage item as React state (updates when any extension page or the worker changes it). */
export function useStorageItem<T>(item: WxtStorageItem<T, Record<string, unknown>>): { value: T; ready: boolean } {
  const [state, setState] = useState<{ value: T; ready: boolean }>({ value: item.fallback, ready: false });
  useEffect(() => {
    let alive = true;
    void item.getValue().then((value) => alive && setState({ value, ready: true }));
    const unwatch = item.watch((value) => setState({ value: value ?? item.fallback, ready: true }));
    return () => {
      alive = false;
      unwatch();
    };
  }, [item]);
  return state;
}

export type ConnectionState =
  | { status: "loading" }
  | { status: "connected"; connection: Connection }
  | { status: "pending"; pending: PendingConnect; problem: AuthProblem | null }
  | { status: "disconnected"; problem: AuthProblem | null };

export function useConnectionState(): ConnectionState {
  const conn = useStorageItem(connectionItem);
  const problem = useStorageItem(authProblemItem);
  const pending = useStorageItem(pendingConnectItem);
  if (!conn.ready || !problem.ready || !pending.ready) return { status: "loading" };
  if (conn.value) return { status: "connected", connection: conn.value };
  if (pending.value) return { status: "pending", pending: pending.value, problem: problem.value };
  return { status: "disconnected", problem: problem.value };
}

/** The current time, re-rendering every `everyMs`. */
export function useNow(everyMs = 5000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    addEventListener("online", up);
    addEventListener("offline", down);
    return () => {
      removeEventListener("online", up);
      removeEventListener("offline", down);
    };
  }, []);
  return online;
}
