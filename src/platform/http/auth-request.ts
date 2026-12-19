import { CLIENT_IP_HEADER, resolveClientIp, trustedProxyHops } from "./client-ip";

/**
 * A copy of `request` whose CLIENT_IP_HEADER holds the client IP resolved through
 * TRUSTED_PROXY_HOPS. A value the client sent in that header is always discarded.
 */
export function withResolvedClientIp(request: Request, hops: number = trustedProxyHops()): Request {
  const headers = new Headers(request.headers);
  headers.delete(CLIENT_IP_HEADER);
  const ip = resolveClientIp(request.headers, hops);
  if (ip) headers.set(CLIENT_IP_HEADER, ip);
  const hasBody = request.method !== "GET" && request.method !== "HEAD" && request.body !== null;
  return new Request(request.url, {
    method: request.method,
    headers,
    body: hasBody ? request.body : undefined,
    redirect: request.redirect,
    signal: request.signal,
    // Required by Node's fetch for a streamed body.
    ...(hasBody ? ({ duplex: "half" } as RequestInit) : {}),
  });
}
