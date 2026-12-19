/**
 * The side panel's live feed while it is open (EXT-07, NOTES §3): Server-Sent Events from
 * /api/ext/v1/stream with the bearer header (EventSource cannot send one, so this is fetch +
 * eventsource-parser). Events carry ids and types only; the panel refetches through the API.
 * Never used from the background worker (Chrome stops it after 30 s idle).
 */
import { createParser } from "eventsource-parser";
import { EXT_STREAM_PATH, extStreamMessage, type ExtStreamMessage } from "@kw/contract";
import { apiUrl, errorFromResponse, getAccessToken, markDisconnected } from "./auth";
import { connectionItem, type AuthProblem } from "./storage";

export type StreamStatus = "connecting" | "live" | "down";

export interface StreamHandlers {
  onMessage: (msg: ExtStreamMessage) => void;
  onStatus?: (status: StreamStatus) => void;
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      resolve();
    });
  });

/** Back-off: 1 s, 2 s, 4 s … capped at 30 s, with jitter. */
export function backoffMs(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5)) + Math.floor(Math.random() * 500);
}

/** Open the stream; returns a function that closes it for good. */
export function openStream(handlers: StreamHandlers): () => void {
  const life = new AbortController();
  let attempt = 0;

  const run = async () => {
    while (!life.signal.aborted) {
      handlers.onStatus?.("connecting");
      try {
        const conn = await connectionItem.getValue();
        if (!conn) return;
        let token = await getAccessToken();
        const open = (t: string) =>
          fetch(apiUrl(conn.origin, EXT_STREAM_PATH), {
            headers: { Authorization: `Bearer ${t}`, Accept: "text/event-stream" },
            credentials: "omit",
            cache: "no-store",
            signal: life.signal,
          });
        let res = await open(token);
        if (res.status === 401) {
          const err = await errorFromResponse(res);
          if (err.disconnects) {
            await markDisconnected(err.code as AuthProblem["code"]);
            return;
          }
          token = await getAccessToken({ force: true, stale: token });
          res = await open(token);
        }
        if (!res.ok || !res.body) throw new Error(`stream answered ${res.status}`);

        const parser = createParser({
          onEvent(ev) {
            if (ev.event === "ready") {
              attempt = 0;
              handlers.onStatus?.("live");
              return;
            }
            if (ev.event !== "message") return;
            let data: unknown;
            try {
              data = JSON.parse(ev.data);
            } catch {
              return;
            }
            const parsed = extStreamMessage.safeParse(data);
            if (parsed.success) handlers.onMessage(parsed.data);
          },
        });
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          parser.feed(value);
        }
      } catch {
        if (life.signal.aborted) return;
      }
      handlers.onStatus?.("down");
      attempt += 1;
      await sleep(backoffMs(attempt), life.signal);
    }
  };
  void run();
  return () => life.abort();
}
