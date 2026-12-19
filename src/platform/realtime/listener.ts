import "server-only";
import { Client } from "pg";
import { env } from "../env";
import { logger } from "../logger";
import { REALTIME_PG_CHANNEL, type RealtimeMessage } from "./publish";

type Listener = (msg: RealtimeMessage) => void;

/**
 * One dedicated LISTEN connection per process, fanned out in memory to SSE streams.
 * Reconnects with backoff; while disconnected, clients fall back to polling.
 */
class RealtimeHub {
  private client: Client | null = null;
  private connecting: Promise<void> | null = null;
  private listeners = new Map<string, Set<Listener>>();
  private backoff = 1000;
  connected = false;

  private async connect() {
    if (this.client || this.connecting) return this.connecting ?? undefined;
    this.connecting = (async () => {
      const client = new Client({ connectionString: env().DATABASE_URL, application_name: "portal-realtime" });
      client.on("notification", (n) => {
        if (n.channel !== REALTIME_PG_CHANNEL || !n.payload) return;
        try {
          const msg = JSON.parse(n.payload) as RealtimeMessage;
          this.listeners.get(msg.channel)?.forEach((l) => l(msg));
        } catch (err) {
          logger.warn({ err }, "bad realtime payload");
        }
      });
      const onDown = (err?: unknown) => {
        if (err) logger.warn({ err }, "realtime listener disconnected");
        this.connected = false;
        this.client = null;
        client.removeAllListeners();
        client.end().catch(() => undefined);
        if (this.listeners.size > 0) {
          setTimeout(() => void this.connect().catch(() => undefined), this.backoff);
          this.backoff = Math.min(this.backoff * 2, 30_000);
        }
      };
      client.on("error", onDown);
      client.on("end", () => onDown());
      await client.connect();
      await client.query(`LISTEN ${REALTIME_PG_CHANNEL}`);
      this.client = client;
      this.connected = true;
      this.backoff = 1000;
    })().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  async subscribe(channelNames: readonly string[], listener: Listener): Promise<() => void> {
    for (const c of channelNames) {
      if (!this.listeners.has(c)) this.listeners.set(c, new Set());
      this.listeners.get(c)!.add(listener);
    }
    try {
      await this.connect();
    } catch (err) {
      logger.warn({ err }, "realtime connect failed; clients will poll");
    }
    return () => {
      for (const c of channelNames) {
        const set = this.listeners.get(c);
        set?.delete(listener);
        if (set && set.size === 0) this.listeners.delete(c);
      }
    };
  }
}

const g = globalThis as typeof globalThis & { __kwRealtimeHub?: RealtimeHub };
export const realtimeHub: RealtimeHub = g.__kwRealtimeHub ?? (g.__kwRealtimeHub = new RealtimeHub());
