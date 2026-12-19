/**
 * Non-production email guard: outside production a real send needs an explicit
 * EMAIL_DRIVER=smtp|resend AND a recipient on EMAIL_DEV_ALLOWLIST; auto resolves to log.
 * Production behaviour is unchanged. No network: SMTP goes to a JSON transport and Resend
 * is mocked. Fake credentials only.
 */
import nodemailer, { type Transporter } from "nodemailer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const resendSend = vi.hoisted(() => vi.fn(async () => ({ data: { id: "re_fake_1" }, error: null })));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: resendSend };
  },
}));

import { emailSettings, guardedAllowlist, isAllowlistedAddress, isLocalAppUrl, parseEmailAllowlist, type Env } from "@/platform/env";
import { logger } from "@/platform/logger";
import { deliverEmail, devSuppression, setSmtpTransportForTesting, verifyEmailTransport } from "@/platform/email";

const FAKE_PASS = "zqzqyxyxwvwvutut";

type NodeEnv = "development" | "test" | "production";
type Driver = "auto" | "smtp" | "resend" | "log";

function mk(nodeEnv: NodeEnv, driver: Driver, allowlist?: string, over: Partial<Env> = {}): Env {
  return {
    NODE_ENV: nodeEnv,
    // A real deployment's URL: a localhost APP_URL keeps the guard on even in production.
    APP_URL: "https://portal.example.test",
    EMAIL_DRIVER: driver,
    SMTP_HOST: "smtp.gmail.com",
    SMTP_PORT: 465,
    SMTP_SECURE: undefined,
    // Both credential sets present, as in a developer's .env.local: auto would pick SMTP.
    SMTP_USER: "sender@example.com",
    GMAIL_USER: undefined,
    SMTP_PASS: FAKE_PASS,
    GOOGLE_APP_PASS: undefined,
    USER: undefined,
    RESEND_API_KEY: "re_fake_key",
    EMAIL_FROM: undefined,
    EMAIL_FROM_NAME: "Team Portal",
    EMAIL_REPLY_TO: undefined,
    EMAIL_DEV_ALLOWLIST: allowlist,
    ...over,
  } as Env;
}

describe("EMAIL_DEV_ALLOWLIST parsing", () => {
  it("keeps exact addresses and @domains, lower-cased; drops wildcards and junk", () => {
    expect(parseEmailAllowlist(" Ravi@Example.com, @Example.TEST ;bob@x.co\n*, *@x.co, @, foo, @bad, a@b ")).toEqual([
      "ravi@example.com",
      "@example.test",
      "bob@x.co",
    ]);
    expect(parseEmailAllowlist(undefined)).toEqual([]);
    expect(parseEmailAllowlist("")).toEqual([]);
  });

  it("matches an exact address or the exact domain only", () => {
    const list = parseEmailAllowlist("ravi@example.com,@example.test");
    expect(isAllowlistedAddress("Ravi@example.com", list)).toBe(true);
    expect(isAllowlistedAddress("morgan@example.com", list)).toBe(false);
    expect(isAllowlistedAddress("anyone@example.test", list)).toBe(true);
    expect(isAllowlistedAddress("anyone@sub.example.test", list)).toBe(false);
    expect(isAllowlistedAddress("anyone@example.test.evil.com", list)).toBe(false);
  });
});

describe("localhost detection and seeded-domain allowlist entries", () => {
  it("recognises URLs that point at this computer only", () => {
    for (const url of ["http://localhost:3000", "https://LOCALHOST", "http://app.localhost:3000", "http://127.0.0.1:3000", "http://127.1.2.3", "http://[::1]:3000", "http://0.0.0.0:3000"]) {
      expect(isLocalAppUrl(url)).toBe(true);
    }
    for (const url of ["https://portal.example.com", "https://localhost.example.com", "http://10.0.0.5:3000", "not a url", "", undefined]) {
      expect(isLocalAppUrl(url)).toBe(false);
    }
  });

  it("ignores @domain entries for the seed domain and GOOGLE_WORKSPACE_DOMAIN, keeps exact addresses", () => {
    const entries = parseEmailAllowlist("@example.com, ravi@example.com, @acme.example, @example.test");
    expect(guardedAllowlist(entries, "acme.example")).toEqual({
      allowlist: ["ravi@example.com", "@example.test"],
      ignoredDomains: ["@example.com", "@acme.example"],
    });
    const s = emailSettings(mk("development", "smtp", "@example.com, @example.test", { GOOGLE_WORKSPACE_DOMAIN: "example.com" }));
    expect(s.devGuard).toMatchObject({ allowlist: ["@example.test"], ignoredDomains: ["@example.com"] });
    expect(devSuppression("morgan@example.com", s)).toBe("not_allowlisted");
    expect(devSuppression("qa@example.test", s)).toBeNull();
  });
});

describe("emailSettings driver resolution", () => {
  it("auto resolves to log outside production even when SMTP credentials exist", () => {
    for (const env of ["development", "test"] as const) {
      const s = emailSettings(mk(env, "auto"));
      expect(s.driver).toBe("log");
      expect(s.devGuard).toEqual({ reason: "non_production", allowlist: [], ignoredDomains: [], autoSuppressed: "smtp" });
    }
  });

  it("production is unchanged: auto picks SMTP when credentials exist and there is no guard", () => {
    const s = emailSettings(mk("production", "auto", "ravi@example.com"));
    expect(s.driver).toBe("smtp");
    expect(s.devGuard).toBeNull();
  });

  it("a production build whose APP_URL is this computer stays guarded: auto logs", () => {
    for (const url of ["http://localhost:3000", "http://127.0.0.1:3690", "http://[::1]:3000", "http://portal.localhost:3000"]) {
      const s = emailSettings(mk("production", "auto", undefined, { APP_URL: url }));
      expect(s.driver).toBe("log");
      expect(s.devGuard).toMatchObject({ reason: "local_app_url", autoSuppressed: "smtp" });
    }
    const explicit = emailSettings(mk("production", "smtp", "ravi@example.com", { APP_URL: "http://localhost:3000" }));
    expect(explicit.driver).toBe("smtp");
    expect(devSuppression("morgan@example.com", explicit)).toBe("not_allowlisted");
    expect(devSuppression("ravi@example.com", explicit)).toBeNull();
  });

  it("an explicit driver is kept outside production (the allowlist then decides)", () => {
    expect(emailSettings(mk("development", "smtp")).driver).toBe("smtp");
    expect(emailSettings(mk("development", "resend")).driver).toBe("resend");
    expect(emailSettings(mk("development", "log")).devGuard?.autoSuppressed).toBeNull();
  });
});

describe("deliverEmail guard matrix (env × driver × allowlist × recipient)", () => {
  let smtpSend: ReturnType<typeof vi.fn>;
  let info: { mock: { calls: unknown[][] } };

  beforeEach(() => {
    const t = nodemailer.createTransport({ jsonTransport: true });
    smtpSend = vi.fn(t.sendMail.bind(t)) as unknown as ReturnType<typeof vi.fn>;
    Object.assign(t, { sendMail: smtpSend });
    setSmtpTransportForTesting(t as unknown as Transporter);
    resendSend.mockClear();
    info = vi.spyOn(logger, "info") as unknown as { mock: { calls: unknown[][] } };
  });
  afterEach(() => {
    setSmtpTransportForTesting(null);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  const LISTED = "ravi@example.com";
  const DOMAIN_LISTED = "qa@example.test";
  const UNLISTED = "morgan@example.com";
  const allowlists = { none: undefined, exact: LISTED, domain: "@example.test", both: `${LISTED}, @example.test` } as const;

  const cases: { env: NodeEnv; driver: Driver; list: keyof typeof allowlists; to: string; expect: "sent" | "logged" }[] = [];
  for (const env of ["development", "test", "production"] as const) {
    for (const driver of ["auto", "smtp", "resend", "log"] as const) {
      for (const list of Object.keys(allowlists) as (keyof typeof allowlists)[]) {
        for (const to of [LISTED, DOMAIN_LISTED, UNLISTED]) {
          const allowed = parseEmailAllowlist(allowlists[list]);
          let outcome: "sent" | "logged";
          if (env === "production") outcome = driver === "log" ? "logged" : "sent";
          else outcome = (driver === "smtp" || driver === "resend") && isAllowlistedAddress(to, allowed) ? "sent" : "logged";
          cases.push({ env, driver, list, to, expect: outcome });
        }
      }
    }
  }

  it.each(cases)("NODE_ENV=$env EMAIL_DRIVER=$driver allowlist=$list to=$to → $expect", async (c) => {
    vi.stubEnv("NODE_ENV", c.env);
    const settings = emailSettings(mk(c.env, c.driver, allowlists[c.list]));
    const res = await deliverEmail({ to: c.to, subject: "Hello", html: "<p>Hi</p>", text: "Hi", tag: "test" }, settings);
    expect(res.mode).toBe(c.expect);
    const delivered = smtpSend.mock.calls.length + resendSend.mock.calls.length;
    expect(delivered).toBe(c.expect === "sent" ? 1 : 0);
    if (c.expect === "sent") {
      const resolved = settings.driver;
      expect(resolved === "smtp" ? smtpSend : resendSend).toHaveBeenCalledTimes(1);
    }
    const lines = info.mock.calls.map((call: unknown[]) => call[1]);
    if (c.env !== "production" && c.expect === "logged") {
      expect(res.suppressed).toBeTruthy();
      expect(lines).toContain("email suppressed (non-production)");
    } else {
      expect(res.suppressed).toBeUndefined();
      expect(lines).not.toContain("email suppressed (non-production)");
    }
  });

  it("logs a masked recipient and no body when suppressing", async () => {
    vi.stubEnv("NODE_ENV", "development");
    await deliverEmail({ to: UNLISTED, subject: "Salary slip ready", html: "<p>Secret body</p>", text: "Secret body" }, emailSettings(mk("development", "smtp", LISTED)));
    const all = JSON.stringify(info.mock.calls);
    expect(all).toContain("not_allowlisted");
    expect(all).not.toContain("morgan@");
    expect(all).not.toContain("Secret body");
    expect(all).not.toContain("Salary slip");
    expect(all).not.toContain(FAKE_PASS);
  });

  it("settings resolved for production are still guarded in a non-production process", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const prodSettings = emailSettings(mk("production", "smtp", LISTED));
    expect(devSuppression(LISTED, prodSettings)).toBe("not_allowlisted");
    const res = await deliverEmail({ to: LISTED, subject: "Hello", html: "<p>Hi</p>", text: "Hi" }, prodSettings);
    expect(res.mode).toBe("logged");
    expect(smtpSend).not.toHaveBeenCalled();
  });

  it("verify explains dev mode when auto ignores real credentials", async () => {
    const v = await verifyEmailTransport(emailSettings(mk("development", "auto")));
    expect(v.ok).toBe(false);
    expect(v.reason).toMatch(/Development mode/);
    expect(v.reason).not.toContain(FAKE_PASS);
    expect(smtpSend).not.toHaveBeenCalled();
  });
});
