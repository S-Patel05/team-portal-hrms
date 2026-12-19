import { describe, expect, it } from "vitest";
import { SafeFetchError, checkUrl, isPrivateAddress, resolvePublic, safeFetch } from "@/modules/connectors/safe-fetch";
import { mockHttps } from "../helpers/mock-https";

const policy = { allowedHosts: ["api.client.example.com"], allowedMethods: ["GET", "HEAD"] };
const publicResolver = async () => [{ address: "93.184.216.34", family: 4 }];

async function code(p: Promise<unknown>) {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof SafeFetchError ? e.code : `unexpected: ${(e as Error).message}`;
  }
}

describe("SSRF guard: address classification (PITFALLS F4)", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.5",
    "192.168.1.10",
    "169.254.169.254", // cloud metadata
    "100.64.0.1", // CGNAT
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "198.18.0.1",
    "::1",
    "::",
    "fe80::1",
    "fd00::1234",
    "::ffff:127.0.0.1", // IPv4-mapped loopback
    "::ffff:169.254.169.254",
    "64:ff9b::a00:1", // NAT64 of 10.0.0.1
    "2002:7f00:1::", // 6to4 embedding 127.0.0.1
    "not-an-ip",
  ])("blocks %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each(["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"])("allows public %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe("SSRF guard: URL policy", () => {
  it("requires https, no credentials, standard ports and an allowed host", () => {
    expect(() => checkUrl("http://api.client.example.com/", policy)).toThrowError(/https/);
    expect(() => checkUrl("https://user:pw@api.client.example.com/", policy)).toThrowError(/credentials/);
    expect(() => checkUrl("https://api.client.example.com:22/", policy)).toThrowError(/Port 22/);
    expect(() => checkUrl("https://evil.example.org/", policy)).toThrowError(/allowed hosts/);
    expect(() => checkUrl("https://api.client.example.com/v1", policy)).not.toThrow();
  });

  it("rejects internal names and private literals, including encoded IPv4 forms", () => {
    const p = (h: string) => ({ allowedHosts: [h], allowedMethods: ["GET"] });
    expect(() => checkUrl("https://localhost/", p("localhost"))).toThrowError(SafeFetchError);
    expect(() => checkUrl("https://minio.internal/", p("minio.internal"))).toThrowError(SafeFetchError);
    expect(() => checkUrl("https://metadata.google.internal/", p("metadata.google.internal"))).toThrowError(SafeFetchError);
    expect(() => checkUrl("https://db/", p("db"))).toThrowError(SafeFetchError);
    // WHATWG URL normalises decimal / hex / octal IPv4 to dotted form before our check.
    expect(() => checkUrl("https://2130706433/", p("127.0.0.1"))).toThrowError(/Private/);
    expect(() => checkUrl("https://0x7f000001/", p("127.0.0.1"))).toThrowError(/Private/);
    expect(() => checkUrl("https://[::1]/", p("::1"))).toThrowError(/Private/);
  });

  it("rejects a name when ANY resolved address is private (DNS rebinding / split answers)", async () => {
    expect(await code(resolvePublic("api.client.example.com", async () => [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.7", family: 4 }]))).toBe("private_address");
    expect(await code(resolvePublic("api.client.example.com", async () => { throw new Error("NXDOMAIN"); }))).toBe("dns");
    expect(await resolvePublic("api.client.example.com", publicResolver)).toEqual({ address: "93.184.216.34", family: 4 });
  });
});

describe("safeFetch", () => {
  it("refuses write methods even if a connector lists them", async () => {
    expect(await code(safeFetch({ url: "https://api.client.example.com/x", method: "POST", policy: { ...policy, allowedMethods: ["GET", "POST"] }, resolver: publicResolver }))).toBe("method");
    expect(await code(safeFetch({ url: "https://api.client.example.com/x", method: "DELETE", policy, resolver: publicResolver }))).toBe("method");
  });

  it("connects to the validated IP (pinned lookup) and keeps the host name for TLS", async () => {
    const { transport, calls } = mockHttps({ "api.client.example.com /v1/ping": { status: 200, body: '{"ok":true}' } });
    const res = await safeFetch({ url: "https://api.client.example.com/v1/ping", policy, resolver: publicResolver, transport });
    expect(res.status).toBe(200);
    expect(res.address).toBe("93.184.216.34");
    expect(calls[0].resolved).toBe("93.184.216.34");
    expect(calls[0].hostname).toBe("api.client.example.com");
  });

  it("does not follow redirects and refuses odd content types and oversized bodies", async () => {
    const { transport } = mockHttps({
      "api.client.example.com /r": { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } },
      "api.client.example.com /bin": { status: 200, headers: { "content-type": "application/octet-stream" }, body: "xx" },
      "api.client.example.com /big": { status: 200, body: "x".repeat(2048) },
    });
    expect(await code(safeFetch({ url: "https://api.client.example.com/r", policy, resolver: publicResolver, transport }))).toBe("redirect");
    expect(await code(safeFetch({ url: "https://api.client.example.com/bin", policy, resolver: publicResolver, transport }))).toBe("content_type");
    expect(await code(safeFetch({ url: "https://api.client.example.com/big", policy, resolver: publicResolver, transport, maxBytes: 1024 }))).toBe("too_large");
  });

  it("never connects when the host resolves privately", async () => {
    const { transport, calls } = mockHttps({});
    expect(await code(safeFetch({ url: "https://api.client.example.com/", policy, resolver: async () => [{ address: "169.254.169.254", family: 4 }], transport }))).toBe("private_address");
    expect(calls).toHaveLength(0);
  });
});
