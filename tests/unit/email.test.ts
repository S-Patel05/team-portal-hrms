import nodemailer, { type Transporter } from "nodemailer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emailSettings, type Env, type EmailSettings } from "@/platform/env";
import { logger } from "@/platform/logger";
import {
  checkEmailCircuit,
  classifyEmailError,
  closeEmailCircuit,
  deliverEmail,
  deliveryPauseMs,
  EMAIL_PAUSE_MS,
  openEmailCircuit,
  EmailDeliveryError,
  normalizeAddress,
  renderNotificationEmail,
  sanitizeHeaderText,
  setSmtpTransportForTesting,
  smtpTransportOptions,
  stripAmounts,
  templateFor,
  verifyEmailTransport,
} from "@/platform/email";
import { allNotificationTypes } from "@/platform/notifications/types";

// Obviously fake credentials used only inside these tests.
const FAKE_PASS_SPACED = "zqzq yxyx wvwv utut";
const FAKE_PASS = "zqzqyxyxwvwvutut";
const APP_URL = "https://portal.example.test";

/**
 * A hand-built PRODUCTION env: these tests pin production behaviour (auto picks SMTP when
 * credentials exist). The non-production guard has its own matrix in email-dev-guard.test.ts.
 */
function mk(over: Partial<Env> = {}): Env {
  return {
    NODE_ENV: "production",
    EMAIL_DRIVER: "auto",
    SMTP_HOST: "smtp.gmail.com",
    SMTP_PORT: 465,
    SMTP_SECURE: undefined,
    SMTP_USER: undefined,
    GMAIL_USER: undefined,
    SMTP_PASS: undefined,
    GOOGLE_APP_PASS: undefined,
    USER: undefined,
    RESEND_API_KEY: undefined,
    EMAIL_FROM: undefined,
    EMAIL_FROM_NAME: "Team Portal",
    EMAIL_REPLY_TO: undefined,
    ...over,
  } as Env;
}

function smtpSettings(over: Partial<Env> = {}): EmailSettings {
  return emailSettings(mk({ SMTP_USER: "ravi@example.com", GOOGLE_APP_PASS: FAKE_PASS_SPACED, ...over }));
}

describe("emailSettings (driver selection)", () => {
  it("auto picks smtp when user and app password resolve, stripping spaces from the password", () => {
    const s = smtpSettings();
    expect(s.driver).toBe("smtp");
    expect(s.configured).toBe(true);
    expect(s.userSource).toBe("SMTP_USER");
    expect(s.smtp.pass).toBe(FAKE_PASS);
    expect(s.smtp.secure).toBe(true);
    expect(s.from).toEqual({ name: "Team Portal", address: "ravi@example.com" });
  });

  it("strips every kind of whitespace from the password (tabs, newlines, NBSP-free)", () => {
    expect(emailSettings(mk({ SMTP_USER: "a@b.co", SMTP_PASS: ` ${FAKE_PASS.slice(0, 4)}\t${FAKE_PASS.slice(4, 8)}\n${FAKE_PASS.slice(8)} ` })).smtp.pass).toBe(FAKE_PASS);
  });

  it("treats an empty SMTP_PASS placeholder as unset and falls back to GOOGLE_APP_PASS", () => {
    const s = emailSettings(mk({ SMTP_USER: "a@b.co", SMTP_PASS: "", GOOGLE_APP_PASS: FAKE_PASS_SPACED }));
    expect(s.smtp.pass).toBe(FAKE_PASS);
    expect(s.driver).toBe("smtp");
    expect(emailSettings(mk({ SMTP_USER: "a@b.co", SMTP_PASS: "   ", GOOGLE_APP_PASS: FAKE_PASS })).smtp.pass).toBe(FAKE_PASS);
  });

  it("ignores the OS USER when it is not an email address (macOS shell collision)", () => {
    const s = emailSettings(mk({ USER: "jdoe", GOOGLE_APP_PASS: FAKE_PASS_SPACED }));
    expect(s.smtp.user).toBeNull();
    expect(s.userSource).toBeNull();
    expect(s.driver).toBe("log");
  });

  it("uses USER when it contains @ (Docker/VPS env file is the only source)", () => {
    const s = emailSettings(mk({ USER: "ravi@example.com", GOOGLE_APP_PASS: FAKE_PASS_SPACED }));
    expect(s.driver).toBe("smtp");
    expect(s.userSource).toBe("USER");
    expect(s.smtp.user).toBe("ravi@example.com");
  });

  it("prefers SMTP_USER, then GMAIL_USER, over USER", () => {
    expect(emailSettings(mk({ SMTP_USER: "a@x.co", GMAIL_USER: "b@x.co", USER: "c@x.co", SMTP_PASS: "p" })).smtp.user).toBe("a@x.co");
    const g = emailSettings(mk({ GMAIL_USER: "b@x.co", USER: "c@x.co", SMTP_PASS: "p" }));
    expect(g.smtp.user).toBe("b@x.co");
    expect(g.userSource).toBe("GMAIL_USER");
  });

  it("falls back to resend, then log", () => {
    expect(emailSettings(mk({ RESEND_API_KEY: "re_test" })).driver).toBe("resend");
    expect(emailSettings(mk()).driver).toBe("log");
    expect(emailSettings(mk({ SMTP_USER: "a@x.co" })).driver).toBe("log");
  });

  it("keeps an explicit driver but flags missing credentials", () => {
    const s = emailSettings(mk({ EMAIL_DRIVER: "smtp" }));
    expect(s.driver).toBe("smtp");
    expect(s.configured).toBe(false);
    expect(emailSettings(mk({ EMAIL_DRIVER: "log", SMTP_USER: "a@x.co", SMTP_PASS: "p" })).driver).toBe("log");
  });

  it("derives secure from the port unless set, and parses EMAIL_FROM", () => {
    expect(smtpSettings({ SMTP_PORT: 587 }).smtp.secure).toBe(false);
    expect(smtpSettings({ SMTP_PORT: 587, SMTP_SECURE: true }).smtp.secure).toBe(true);
    expect(smtpSettings({ EMAIL_FROM: "Example HR <hr@example.com>" }).from).toEqual({ name: "Example HR", address: "hr@example.com" });
    expect(smtpSettings({ EMAIL_FROM: "ops@example.com", EMAIL_FROM_NAME: "Ops" }).from).toEqual({ name: "Ops", address: "ops@example.com" });
  });

  it("builds a pooled, rate-limited transport config with protocol logging off", () => {
    const o = smtpTransportOptions(smtpSettings());
    expect(o).toMatchObject({ pool: true, host: "smtp.gmail.com", port: 465, secure: true, maxConnections: 2, logger: false, debug: false });
    expect(o.rateLimit).toBeGreaterThan(0);
  });
});

describe("templates", () => {
  it("has a dedicated template for every registered notification type", () => {
    const missing = allNotificationTypes.filter((t) => templateFor(t.type, t.category).source !== "type").map((t) => t.type);
    expect(missing).toEqual([]);
  });

  it.each(allNotificationTypes.map((t) => [t.type, t] as const))("renders %s", (_type, def) => {
    const r = renderNotificationEmail(
      { type: def.type, category: def.category, title: def.label, body: "Something happened.", href: "/dashboard?x=1", recipientName: "Rohan Mehta", actorName: "Tobias Brandt", mandatory: def.mandatory },
      { appUrl: APP_URL },
    );
    expect(r.subject).toBeTruthy();
    expect(r.subject).not.toMatch(/[\r\n]/);
    expect(r.html).toContain(`${APP_URL}/brand/logo-mark-light.png`);
    expect(r.html).toContain(`${APP_URL}/dashboard?x=1`.replace("&", "&amp;"));
    expect(r.html).toContain("#FF5A1F");
    expect(r.html).toContain(templateFor(def.type, def.category).cta.replace("’", "’"));
    expect(r.text).toContain(`${APP_URL}/dashboard?x=1`);
    expect(r.html).not.toContain("undefined");
    expect(r.text).not.toContain("undefined");
  });

  it("uses a generic template for unknown types and escapes HTML", () => {
    const r = renderNotificationEmail({ type: "new.thing", title: "<script>alert(1)</script>", body: "a & b" }, { appUrl: APP_URL });
    expect(templateFor("new.thing").source).toBe("generic");
    expect(r.html).not.toContain("<script>");
    expect(r.html).toContain("&lt;script&gt;");
    expect(r.html).toContain("a &amp; b");
  });

  it("never links off-portal", () => {
    expect(renderNotificationEmail({ type: "tasks.assigned", title: "x", href: "https://evil.example/phish" }, { appUrl: APP_URL }).url).toBe(`${APP_URL}/`);
    expect(renderNotificationEmail({ type: "tasks.assigned", title: "x", href: "javascript:alert(1)" }, { appUrl: APP_URL }).url).toBe(`${APP_URL}/`);
  });

  it("salary emails carry no amounts, only a link", () => {
    for (const type of ["payroll.slip.ready", "payroll.slip.revised"]) {
      const r = renderNotificationEmail(
        { type, category: "payroll", title: "Your salary slip for November 2026 is ready: PKR 250,000", body: "Net pay PKR 250,000 ($893.50) was transferred.", href: "/my/salary?slip=abc" },
        { appUrl: APP_URL },
      );
      for (const part of [r.subject, r.html, r.text, r.preheader]) {
        expect(part).not.toMatch(/250,000|893\.50|PKR|\$\s?\d/);
      }
      expect(r.text).toContain(`${APP_URL}/my/salary?slip=abc`);
      expect(r.text).toContain("salary amounts are never included in email");
      expect(r.subject).toContain("November 2026");
    }
  });

  it("stripAmounts keeps dates", () => {
    expect(stripAmounts("Slip for 24 November 2026: USD 1,250.00")).toBe("Slip for 24 November 2026:");
  });
});

describe("header injection", () => {
  it.each([
    "ravi@example.com\r\nBcc: victim@example.com",
    "ravi@example.com\nBcc: victim@example.com",
    "ravi@example.com, victim@example.com",
    "Ravi <ravi@example.com>",
    "ravi@example.com x",
    "not-an-email",
    "a@b",
  ])("rejects recipient %j", (bad) => {
    expect(() => normalizeAddress(bad)).toThrow(EmailDeliveryError);
  });

  it("normalizes valid addresses", () => {
    expect(normalizeAddress("  Ravi@Example.COM ")).toBe("Ravi@example.com");
  });

  it("flattens subjects to one line", () => {
    expect(sanitizeHeaderText("Hello\r\nBcc: victim@example.com")).toBe("Hello Bcc: victim@example.com");
  });
});

describe("deliverEmail (no network)", () => {
  let infoSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;
  const logged = () => JSON.stringify([...infoSpy.mock.calls, ...warnSpy.mock.calls, ...errorSpy.mock.calls]);

  beforeEach(() => {
    // deliverEmail also guards on the live NODE_ENV (vitest runs with "test").
    vi.stubEnv("NODE_ENV", "production");
    infoSpy = vi.spyOn(logger, "info");
    warnSpy = vi.spyOn(logger, "warn");
    errorSpy = vi.spyOn(logger, "error");
  });
  afterEach(() => {
    setSmtpTransportForTesting(null);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  const msg = (over: Partial<Parameters<typeof deliverEmail>[0]> = {}) => {
    const r = renderNotificationEmail({ type: "tasks.assigned", category: "assignments", title: "Finish the spec", body: "Due Friday.", href: "/tasks/1" }, { appUrl: APP_URL });
    return { to: "rohan.mehta@example.com", subject: r.subject, html: r.html, text: r.text, tag: "tasks.assigned", ...over };
  };

  it("sends text + HTML parts through the SMTP driver", async () => {
    const t = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
    setSmtpTransportForTesting(t as unknown as Transporter);
    const sendSpy = vi.spyOn(t, "sendMail");
    const res = await deliverEmail(msg(), smtpSettings());
    expect(res.mode).toBe("sent");
    const info = (await sendSpy.mock.results[0]!.value) as { message: Buffer };
    const raw = info.message.toString("utf8");
    expect(raw).toMatch(/Content-Type: text\/plain/);
    expect(raw).toMatch(/Content-Type: text\/html/);
    expect(raw).toMatch(/From: Team Portal <ravi@example\.com>/);
    expect(raw).toMatch(/Auto-Submitted: auto-generated/);
  });

  it("neutralizes CR/LF in the subject (no injected Bcc header)", async () => {
    const t = nodemailer.createTransport({ jsonTransport: true });
    setSmtpTransportForTesting(t as unknown as Transporter);
    const sendSpy = vi.spyOn(t, "sendMail");
    await deliverEmail(msg({ subject: "Hello\r\nBcc: victim@example.com" }), smtpSettings());
    const info = (await sendSpy.mock.results[0]!.value) as { message: string };
    const json = JSON.parse(info.message) as { subject: string; bcc?: unknown; to: unknown };
    expect(json.subject).toBe("Hello Bcc: victim@example.com");
    expect(json.bcc).toBeUndefined();
  });

  it("rejects an injected recipient before anything is sent", async () => {
    const t = nodemailer.createTransport({ jsonTransport: true });
    setSmtpTransportForTesting(t as unknown as Transporter);
    const sendSpy = vi.spyOn(t, "sendMail");
    await expect(deliverEmail(msg({ to: "a@example.com\r\nBcc: victim@example.com" }), smtpSettings())).rejects.toMatchObject({
      code: "invalid_recipient",
      kind: "permanent",
    });
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it("log driver sends nothing and logs no body", async () => {
    const res = await deliverEmail(msg(), emailSettings(mk()));
    expect(res.mode).toBe("logged");
    expect(logged()).not.toContain("Due Friday");
    expect(logged()).not.toContain("Finish the spec");
  });

  it("never puts credentials, subjects or bodies in logs or errors (auth failure)", async () => {
    const failing = {
      sendMail: vi.fn(async () => {
        throw Object.assign(new Error(`Invalid login: 535-5.7.8 Username and Password not accepted for ravi ${FAKE_PASS}`), {
          code: "EAUTH",
          responseCode: 535,
          response: `535-5.7.8 Username and Password not accepted ${FAKE_PASS}`,
          command: "AUTH PLAIN",
        });
      }),
      verify: vi.fn(async () => {
        throw Object.assign(new Error(`Invalid login ${FAKE_PASS}`), { code: "EAUTH", responseCode: 535, response: "535-5.7.8 BadCredentials" });
      }),
      close: vi.fn(),
    };
    setSmtpTransportForTesting(failing as unknown as Transporter);
    const settings = smtpSettings();
    const err = (await deliverEmail(msg(), settings).then(
      () => null,
      (e: unknown) => e,
    )) as EmailDeliveryError;
    expect(err).toBeInstanceOf(EmailDeliveryError);
    expect(err.code).toBe("auth_failed");
    expect(err.permanent).toBe(true);
    expect(err.message).not.toContain(FAKE_PASS);
    expect(err.summary).not.toContain(FAKE_PASS);

    const v = await verifyEmailTransport(settings);
    expect(v.ok).toBe(false);
    expect(v.reason).not.toContain(FAKE_PASS);

    const all = logged();
    expect(all).not.toContain(FAKE_PASS);
    expect(all).not.toContain(FAKE_PASS_SPACED);
    expect(all).not.toContain("Due Friday");
    expect(all).not.toContain("rohan.mehta@");
    expect(all).toContain("auth_failed");
  });

  it("verify succeeds without sending", async () => {
    const ok = { sendMail: vi.fn(), verify: vi.fn(async () => true), close: vi.fn() };
    setSmtpTransportForTesting(ok as unknown as Transporter);
    const v = await verifyEmailTransport(smtpSettings());
    expect(v.ok).toBe(true);
    expect(ok.sendMail).not.toHaveBeenCalled();
  });
});

describe("classifyEmailError", () => {
  const c = (e: Record<string, unknown>) => classifyEmailError(Object.assign(new Error("x"), e));
  it("classifies permanent vs transient failures", () => {
    expect(c({ code: "EAUTH", responseCode: 535 })).toMatchObject({ code: "auth_failed", kind: "permanent" });
    expect(c({ code: "EAUTH", responseCode: 534, response: "534-5.7.9 Application-specific password required" })).toMatchObject({ code: "app_password_required", kind: "permanent" });
    expect(c({ code: "EAUTH", responseCode: 454, response: "454 4.7.0 Too many login attempts" })).toMatchObject({ code: "login_throttled", kind: "transient" });
    expect(c({ code: "EENVELOPE", responseCode: 550, response: "550 5.1.1 The email account does not exist" })).toMatchObject({ code: "invalid_recipient", kind: "permanent" });
    expect(c({ code: "EMESSAGE", responseCode: 550, response: "550 5.4.5 Daily user sending limit exceeded" })).toMatchObject({ code: "sending_limit", kind: "permanent" });
    expect(c({ code: "EMESSAGE", responseCode: 421, response: "421 4.7.0 Try again later" })).toMatchObject({ kind: "transient" });
    expect(c({ code: "ETIMEDOUT" })).toMatchObject({ code: "timeout", kind: "transient" });
    expect(c({ code: "ESOCKET" })).toMatchObject({ code: "connection", kind: "transient" });
    expect(c({ code: "ENOAUTH" })).toMatchObject({ code: "not_configured", kind: "permanent" });
  });
});

describe("delivery pause + circuit breaker", () => {
  const c = (e: Record<string, unknown>) => classifyEmailError(Object.assign(new Error("x"), e));
  afterEach(() => closeEmailCircuit());

  it("pauses on mailbox-level failures only", () => {
    expect(deliveryPauseMs(c({ code: "EAUTH", responseCode: 535 }))).toBe(EMAIL_PAUSE_MS.credentials);
    expect(deliveryPauseMs(c({ code: "EAUTH", responseCode: 534, response: "534-5.7.9 Application-specific password required" }))).toBe(EMAIL_PAUSE_MS.credentials);
    expect(deliveryPauseMs(c({ code: "EAUTH", responseCode: 454, response: "454 4.7.0 Too many login attempts" }))).toBe(EMAIL_PAUSE_MS.loginThrottled);
    expect(deliveryPauseMs(c({ code: "EMESSAGE", responseCode: 550, response: "550 5.4.5 Daily user sending limit exceeded" }))).toBe(EMAIL_PAUSE_MS.sendingLimit);
    expect(deliveryPauseMs(c({ code: "EENVELOPE", responseCode: 550, response: "550 5.1.1 nope" }))).toBeNull();
    expect(deliveryPauseMs(c({ code: "ETIMEDOUT" }))).toBeNull();
  });

  it("opens, lets one probe through after the pause, and resets when credentials change", () => {
    const s = smtpSettings();
    const t0 = new Date("2026-01-01T00:00:00Z");
    expect(checkEmailCircuit(s, t0)).toEqual({ open: false, probe: false });
    expect(openEmailCircuit(c({ code: "ETIMEDOUT" }), s, t0)).toBeNull();
    const first = openEmailCircuit(c({ code: "EAUTH", responseCode: 535 }), s, t0);
    expect(first).toEqual({ retryAt: new Date(t0.getTime() + EMAIL_PAUSE_MS.credentials), opened: true });
    expect(checkEmailCircuit(s, new Date(t0.getTime() + 60_000))).toMatchObject({ open: true, code: "auth_failed" });

    const later = new Date(t0.getTime() + EMAIL_PAUSE_MS.credentials);
    expect(checkEmailCircuit(s, later)).toEqual({ open: false, probe: true });
    // Only one probe: the next caller waits for its outcome.
    expect(checkEmailCircuit(s, later)).toMatchObject({ open: true });
    expect(openEmailCircuit(c({ code: "EAUTH", responseCode: 535 }), s, later)?.opened).toBe(false);

    const rotated = smtpSettings({ GOOGLE_APP_PASS: "abcd efgh ijkl mnop" });
    expect(checkEmailCircuit(rotated, later)).toEqual({ open: false, probe: false });
  });
});
