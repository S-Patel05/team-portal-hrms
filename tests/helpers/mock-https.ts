import { EventEmitter } from "node:events";
import { Readable } from "node:stream";

export interface MockRoute {
  status: number;
  headers?: Record<string, string>;
  body?: string;
}

export interface MockCall {
  hostname: string;
  path: string;
  method: string;
  headers: Record<string, string>;
  /** Address the transport would connect to (from the pinned lookup). */
  resolved: string | null;
}

/**
 * Fake `https.request` for the SSRF-safe fetcher: records each call (including the IP the
 * pinned `lookup` hands out) and answers from a route table keyed by "host path".
 */
export function mockHttps(routes: Record<string, MockRoute>, calls: MockCall[] = []) {
  const transport = ((options: Record<string, unknown>, cb: (res: Readable & { statusCode: number; headers: Record<string, string> }) => void) => {
    const req = new EventEmitter() as EventEmitter & { setTimeout: (ms: number, fn: () => void) => void; end: () => void; destroy: () => void };
    req.setTimeout = () => undefined;
    req.destroy = () => undefined;
    req.end = () => {
      const lookup = options.lookup as ((h: string, o: unknown, cb: (e: Error | null, a: string) => void) => void) | undefined;
      let resolved: string | null = null;
      lookup?.(String(options.hostname), {}, (_e, a) => {
        resolved = a;
      });
      const path = String(options.path);
      calls.push({ hostname: String(options.hostname), path, method: String(options.method), headers: (options.headers ?? {}) as Record<string, string>, resolved });
      const route = routes[`${options.hostname} ${path.split("?")[0]}`] ?? { status: 404, headers: { "content-type": "application/json" }, body: '{"error":"not found"}' };
      const res = Readable.from([Buffer.from(route.body ?? "")]) as Readable & { statusCode: number; headers: Record<string, string> };
      res.statusCode = route.status;
      res.headers = { "content-type": "application/json", ...(route.headers ?? {}) };
      setImmediate(() => cb(res));
    };
    return req;
  }) as unknown as typeof import("node:https").request;
  return { transport, calls };
}
