/**
 * SSRF-safe fetcher for connected client systems (ENG-04, PITFALLS F4).
 *  - https only, standard ports only, no credentials in the URL
 *  - host must be the connector's base host or an explicitly allowed host
 *  - DNS resolved by us; EVERY resolved address must be public (private, loopback,
 *    link-local, CGNAT, metadata, multicast, documentation, IPv4-mapped/NAT64/6to4 blocked)
 *  - the socket connects to the validated IP (pinned via `lookup`) so DNS rebinding cannot
 *    swap in an internal address between check and connect; TLS SNI/Host keep the name
 *  - no redirects followed; method allowlist (GET/HEAD by default); time and size limits;
 *    content-type allowlist; no ambient cookies or proxies
 * Pure Node (no server-only) so it is unit-testable with an injected resolver.
 */
import { BlockList, isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import https from "node:https";

export type SafeFetchErrorCode =
  | "invalid_url"
  | "scheme"
  | "credentials_in_url"
  | "port"
  | "host_not_allowed"
  | "method"
  | "private_address"
  | "dns"
  | "timeout"
  | "too_large"
  | "redirect"
  | "content_type"
  | "network";

export class SafeFetchError extends Error {
  constructor(
    readonly code: SafeFetchErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "SafeFetchError";
  }
}

// Separate lists: Node's BlockList matches IPv4 addresses against IPv4-mapped IPv6 rules.
const blockedV4 = new BlockList();
const blockedV6 = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blockedV4.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["::ffff:0:0", 96], // IPv4-mapped
  ["64:ff9b::", 96], // NAT64
  ["64:ff9b:1::", 48],
  ["100::", 64], // discard
  ["2001::", 23], // IETF protocol assignments incl. Teredo
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4 (can embed private IPv4)
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
] as const) {
  blockedV6.addSubnet(net, prefix, "ipv6");
}

/** True when an IP literal is not a public unicast address. Unknown strings count as private. */
export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return blockedV4.check(ip, "ipv4");
  if (family === 6) {
    const lower = ip.toLowerCase().split("%")[0];
    return blockedV6.check(lower, "ipv6");
  }
  return true;
}

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".intranet", ".lan", ".home.arpa", ".corp", ".svc", ".cluster.local"];
const BLOCKED_HOSTS = new Set(["localhost", "metadata", "metadata.google.internal", "instance-data", "kubernetes.default"]);
export const DEFAULT_PORTS = [443, 8443];

export type Resolver = (hostname: string) => Promise<{ address: string; family: number }[]>;
const defaultResolver: Resolver = (hostname) => dnsLookup(hostname, { all: true, verbatim: true });

export interface UrlPolicy {
  allowedHosts: string[];
  allowedPorts?: number[];
}

/** Static checks that need no network (also used when a manager saves a connector). */
export function checkUrl(raw: string, policy: UrlPolicy): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SafeFetchError("invalid_url", "That is not a valid URL.");
  }
  if (url.protocol !== "https:") throw new SafeFetchError("scheme", "Only https:// addresses can be connected.");
  if (url.username || url.password) throw new SafeFetchError("credentials_in_url", "Do not put credentials in the URL; store them in the vault.");
  const port = url.port ? Number(url.port) : 443;
  if (!(policy.allowedPorts ?? DEFAULT_PORTS).includes(port)) throw new SafeFetchError("port", `Port ${port} is not allowed.`);
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (BLOCKED_HOSTS.has(host) || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new SafeFetchError("host_not_allowed", "Internal host names cannot be connected.");
  }
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new SafeFetchError("private_address", "Private, loopback and metadata addresses are blocked.");
  } else if (!host.includes(".")) {
    throw new SafeFetchError("host_not_allowed", "Use a fully qualified public host name.");
  }
  const allowed = policy.allowedHosts.map((h) => h.toLowerCase().replace(/\.$/, ""));
  if (!allowed.includes(host)) throw new SafeFetchError("host_not_allowed", `${host} is not one of this connector's allowed hosts.`);
  return url;
}

/** Resolve and require every address to be public; returns the address to pin. */
export async function resolvePublic(hostname: string, resolver: Resolver = defaultResolver): Promise<{ address: string; family: 4 | 6 }> {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new SafeFetchError("private_address", "Private, loopback and metadata addresses are blocked.");
    return { address: host, family: isIP(host) as 4 | 6 };
  }
  let addrs: { address: string; family: number }[];
  try {
    addrs = await resolver(host);
  } catch {
    throw new SafeFetchError("dns", `Could not resolve ${host}.`);
  }
  if (addrs.length === 0) throw new SafeFetchError("dns", `${host} has no addresses.`);
  if (addrs.some((a) => isPrivateAddress(a.address))) {
    throw new SafeFetchError("private_address", `${host} resolves to a private or internal address.`);
  }
  const first = addrs[0];
  return { address: first.address, family: first.family === 6 ? 6 : 4 };
}

export const ALLOWED_CONTENT_TYPES = [/^application\/(json|[\w.+-]+\+json)\b/i, /^text\//i, /^application\/(x-)?yaml\b/i, /^application\/xml\b/i];

export interface SafeFetchRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  policy: UrlPolicy & { allowedMethods: string[] };
  timeoutMs?: number;
  maxBytes?: number;
  resolver?: Resolver;
  /** Tests only: transport override. */
  transport?: typeof https.request;
}

export interface SafeFetchResponse {
  status: number;
  contentType: string;
  body: Buffer;
  address: string;
  durationMs: number;
}

export async function safeFetch(req: SafeFetchRequest): Promise<SafeFetchResponse> {
  const method = (req.method ?? "GET").toUpperCase();
  if (!req.policy.allowedMethods.map((m) => m.toUpperCase()).includes(method) || !["GET", "HEAD"].includes(method)) {
    throw new SafeFetchError("method", `${method} requests are not allowed (read-only connector).`);
  }
  const url = checkUrl(req.url, req.policy);
  const pinned = await resolvePublic(url.hostname, req.resolver);
  const timeoutMs = Math.min(req.timeoutMs ?? 10_000, 20_000);
  const maxBytes = Math.min(req.maxBytes ?? 2 * 1024 * 1024, 5 * 1024 * 1024);
  const started = Date.now();
  const transport = req.transport ?? https.request;

  return new Promise<SafeFetchResponse>((resolve, reject) => {
    let settled = false;
    const fail = (e: SafeFetchError) => {
      if (settled) return;
      settled = true;
      reject(e);
    };
    const request = transport(
      {
        protocol: "https:",
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        servername: isIP(url.hostname.replace(/^\[|\]$/g, "")) ? undefined : url.hostname,
        port: url.port ? Number(url.port) : 443,
        path: `${url.pathname}${url.search}`,
        method,
        agent: false,
        headers: { "user-agent": "TeamPortal-Connector/1.0 (read-only)", accept: "application/json, text/plain;q=0.8, */*;q=0.1", ...req.headers },
        // Pin the connection to the address we validated (defeats DNS rebinding).
        lookup: (_host: string, opts: unknown, cb: (err: Error | null, address: string | { address: string; family: number }[], family?: number) => void) => {
          const all = typeof opts === "object" && opts !== null && (opts as { all?: boolean }).all;
          if (all) cb(null, [{ address: pinned.address, family: pinned.family }]);
          else cb(null, pinned.address, pinned.family);
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          return fail(new SafeFetchError("redirect", `The server redirected (${status}); redirects are not followed.`));
        }
        const contentType = String(res.headers["content-type"] ?? "");
        if (method !== "HEAD" && contentType && !ALLOWED_CONTENT_TYPES.some((re) => re.test(contentType))) {
          res.resume();
          return fail(new SafeFetchError("content_type", `Unsupported response type ${contentType.split(";")[0]}.`));
        }
        const declared = Number(res.headers["content-length"] ?? 0);
        if (declared > maxBytes) {
          res.destroy();
          return fail(new SafeFetchError("too_large", "The response is larger than the connector limit."));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            res.destroy();
            fail(new SafeFetchError("too_large", "The response is larger than the connector limit."));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => {
          if (settled) return;
          settled = true;
          resolve({ status, contentType, body: Buffer.concat(chunks), address: pinned.address, durationMs: Date.now() - started });
        });
        res.on("error", () => fail(new SafeFetchError("network", "The connection failed while reading the response.")));
      },
    );
    request.setTimeout(timeoutMs, () => {
      request.destroy();
      fail(new SafeFetchError("timeout", `The server did not answer within ${Math.round(timeoutMs / 1000)} s.`));
    });
    request.on("error", () => fail(new SafeFetchError("network", "Could not connect to the server.")));
    request.end();
  });
}
