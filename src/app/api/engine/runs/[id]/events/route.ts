import { eq } from "drizzle-orm";
import { getActor } from "@/platform/authz";
import { startStreamRevalidation } from "@/platform/authz/revalidate";
import { db } from "@/platform/db/client";
import { realtimeHub } from "@/platform/realtime/listener";
import { engineRuns } from "@/modules/engine/schema";
import { eventsAfter, getRunForActor, isTerminal, runChannel } from "@/modules/engine/runs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Live run progress (ENG-08) as Server-Sent Events. Replays the run's append-only event
 * log after `Last-Event-ID` (or `?after=`), then tails it via Postgres LISTEN/NOTIFY with
 * a 2-second poll as fallback, so a client that leaves and returns (or reconnects after a
 * network drop) resumes exactly where it stopped. Authorized through the run's project.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor) return new Response("Unauthenticated", { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  try {
    await getRunForActor(actor, id);
  } catch {
    return new Response("Not found", { status: 404 });
  }
  const url = new URL(request.url);
  const header = request.headers.get("last-event-id");
  let last = Number(header ?? url.searchParams.get("after") ?? 0);
  if (!Number.isFinite(last) || last < 0) last = 0;

  const encoder = new TextEncoder();
  let closed = false;
  let unsubscribe: (() => void) | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;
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
        if (poll) clearInterval(poll);
        if (heartbeat) clearInterval(heartbeat);
        stopRevalidation?.();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      let pumping: Promise<void> = Promise.resolve();
      const pump = () => {
        pumping = pumping.then(async () => {
          if (closed) return;
          try {
            for (;;) {
              const batch = await eventsAfter(id, last, 500);
              for (const e of batch) {
                write(`id: ${e.seq}\nevent: run\ndata: ${JSON.stringify(e)}\n\n`);
                last = e.seq;
              }
              if (batch.length < 500) break;
            }
            const [run] = await db.select({ status: engineRuns.status }).from(engineRuns).where(eq(engineRuns.id, id));
            if (!run || isTerminal(run.status)) {
              write(`event: end\ndata: ${JSON.stringify({ status: run?.status ?? "gone" })}\n\n`);
              close();
            }
          } catch {
            /* transient DB error: the next tick retries */
          }
        });
        return pumping;
      };
      write("retry: 3000\n\n");
      unsubscribe = await realtimeHub.subscribe([runChannel(id)], () => void pump());
      await pump();
      poll = setInterval(() => void pump(), 2_000);
      heartbeat = setInterval(() => write(": ping\n\n"), 15_000);
      // AUTH-05: `delta` events carry generated (confidential) text, so re-check the session,
      // the employee and their project access with a freshly loaded actor every 30 s.
      stopRevalidation = startStreamRevalidation({
        actor,
        check: (fresh) => getRunForActor(fresh, id),
        onFail: () => {
          write(`event: end\ndata: ${JSON.stringify({ status: "unauthorized" })}\n\n`);
          close();
        },
      });
      request.signal.addEventListener("abort", close);
    },
    cancel() {
      closed = true;
      unsubscribe?.();
      if (poll) clearInterval(poll);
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
