import "server-only";
import type { Actor } from "../authz/actor";
import { startStreamRevalidation } from "../authz/revalidate";
import { realtimeHub } from "./listener";
import type { RealtimeMessage } from "./publish";

export interface SseOptions {
  actor: Actor;
  channels: string[];
  request: Request;
  /**
   * Extra check run with the freshly re-resolved actor. The session (still present, not
   * expired), the employee's status and their permissions are ALWAYS re-checked, every
   * `streamRevalidation.everyMs` (30 s), so a deactivated user or a revoked session loses
   * the stream within the AUTH-05 window.
   */
  revalidate?: (fresh: Actor) => Promise<boolean>;
  revalidateEveryMs?: number;
  /** Drop a message before it is sent (e.g. My space pings on a "view as" stream). True = drop. */
  drop?: (msg: RealtimeMessage) => boolean;
}

/**
 * Build an SSE Response that relays realtime messages on the given (already authorized)
 * channels. Sends a heartbeat every 25s and closes when the actor stops being valid.
 */
export function createSseResponse(opts: SseOptions): Response {
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let stopRevalidation: (() => void) | null = null;
  let closed = false;
  let seq = 0;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        if (closed) return;
        seq += 1;
        controller.enqueue(encoder.encode(`id: ${seq}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      const close = () => {
        if (closed) return;
        closed = true;
        unsubscribe?.();
        if (heartbeat) clearInterval(heartbeat);
        stopRevalidation?.();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      controller.enqueue(encoder.encode(`retry: 5000\n\n`));
      unsubscribe = await realtimeHub.subscribe(opts.channels, (msg: RealtimeMessage) => {
        if (opts.drop?.(msg)) return;
        send("message", msg);
      });
      send("ready", { channels: opts.channels, live: realtimeHub.connected });
      heartbeat = setInterval(() => {
        if (!closed) controller.enqueue(encoder.encode(`: ping\n\n`));
      }, 25_000);
      stopRevalidation = startStreamRevalidation({
        actor: opts.actor,
        check: opts.revalidate,
        everyMs: opts.revalidateEveryMs,
        onFail: () => {
          send("message", { channel: `employee:${opts.actor.employeeId}`, data: { type: "session.revoked" } });
          close();
        },
      });
      opts.request.signal.addEventListener("abort", close);
    },
    cancel() {
      closed = true;
      unsubscribe?.();
      if (heartbeat) clearInterval(heartbeat);
      stopRevalidation?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
