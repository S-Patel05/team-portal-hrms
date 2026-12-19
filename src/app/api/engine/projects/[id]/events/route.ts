import { getActor } from "@/platform/authz";
import { startStreamRevalidation } from "@/platform/authz/revalidate";
import { realtimeHub } from "@/platform/realtime/listener";
import { assertProjectAccess } from "@/modules/clients/service";
import { projectChannel } from "@/modules/engine/runs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Project change feed (sources, chat, runs, connectors) as SSE. Payloads are event types
 * and ids only; the page refetches through its authorized server components. Access is
 * re-checked every 30 s so removed members stop receiving updates.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor) return new Response("Unauthenticated", { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  try {
    await assertProjectAccess(actor, id, "read");
  } catch {
    return new Response("Not found", { status: 404 });
  }

  const encoder = new TextEncoder();
  let closed = false;
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let stopRevalidation: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (chunk: string) => {
        if (!closed) controller.enqueue(encoder.encode(chunk));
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
      write("retry: 5000\n\n");
      unsubscribe = await realtimeHub.subscribe([projectChannel(id)], (msg) => write(`event: change\ndata: ${JSON.stringify(msg.data)}\n\n`));
      write(`event: ready\ndata: ${JSON.stringify({ live: realtimeHub.connected })}\n\n`);
      heartbeat = setInterval(() => write(": ping\n\n"), 15_000);
      // Re-resolve the session, the employee and their permissions (a stale in-memory actor
      // would never lose access), then re-check project access with that fresh actor.
      stopRevalidation = startStreamRevalidation({
        actor,
        check: (fresh) => assertProjectAccess(fresh, id, "read"),
        onFail: close,
      });
      request.signal.addEventListener("abort", close);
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
