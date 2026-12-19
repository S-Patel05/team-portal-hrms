/**
 * Company settings → Email card: outside production it states the effective mode ("Dev mode:
 * emails are logged unless …") so nobody is surprised; in production it does not.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/modules/settings/actions", () => ({
  requeueFailedEmailsAction: vi.fn(),
  sendTestEmailAction: vi.fn(),
  verifyEmailConnectionAction: vi.fn(),
}));
vi.mock("@/modules/org/components/form-bits", () => ({ useAction: () => ({ pending: false, run: vi.fn() }) }));

import { EmailCard } from "@/modules/settings/components/email-card";
import type { EmailStatus } from "@/modules/settings/email";

function status(over: Partial<EmailStatus> = {}): EmailStatus {
  return {
    driver: "log",
    configured: true,
    from: "Team Portal <sender@example.com>",
    replyTo: null,
    smtp: null,
    lastVerify: null,
    lastTest: null,
    senderDiffers: false,
    sent7d: 0,
    failed7d: 0,
    retryable: 0,
    queued: 0,
    lastFailure: null,
    paused: null,
    devMode: { reason: "non_production", allowlistSize: 0, allowedDomains: [], ignoredDomains: [], youAllowlisted: false, autoSuppressed: "smtp" },
    ...over,
  };
}

const render = (s: EmailStatus) =>
  renderToStaticMarkup(<EmailCard status={s} timeZone="Asia/Karachi" myEmail="ravi@example.com" />)
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"');

describe("EmailCard dev mode", () => {
  it("auto with credentials in development: dev-mode note and logging-only badge", () => {
    const text = render(status());
    expect(text).toContain("Dev mode: emails are logged unless the recipient is on EMAIL_DEV_ALLOWLIST and EMAIL_DRIVER=smtp");
    expect(text).toContain("SMTP credentials are set, but EMAIL_DRIVER=auto never sends outside production");
    expect(text).toContain("Dev mode: logging only");
    expect(text).not.toContain("To send through Gmail");
  });

  it("explicit smtp with an allowlist: says who receives real email", () => {
    const text = render(
      status({
        driver: "smtp",
        smtp: { host: "smtp.gmail.com", port: 465, secure: true, userSource: "SMTP_USER" },
        devMode: { reason: "non_production", allowlistSize: 2, allowedDomains: [], ignoredDomains: [], youAllowlisted: true, autoSuppressed: null },
      }),
    );
    expect(text).toContain("Dev mode: emails are logged unless");
    expect(text).toContain("only the 2 allowlisted entries receive real email. Your address is on the list.");
    expect(text).not.toContain("Dev mode: logging only");
  });

  it("explicit smtp with an empty allowlist: logging only", () => {
    const text = render(
      status({ driver: "smtp", devMode: { reason: "non_production", allowlistSize: 0, allowedDomains: [], ignoredDomains: [], youAllowlisted: false, autoSuppressed: null } }),
    );
    expect(text).toContain("EMAIL_DEV_ALLOWLIST is empty");
    expect(text).toContain("Dev mode: logging only");
  });

  it("warns that an @domain entry mails everyone on it, and lists ignored seeded-domain entries", () => {
    const text = render(
      status({
        driver: "smtp",
        devMode: {
          reason: "non_production",
          allowlistSize: 1,
          allowedDomains: ["@example.test"],
          ignoredDomains: ["@example.com"],
          youAllowlisted: false,
          autoSuppressed: null,
        },
      }),
    );
    expect(text).toContain("Everyone at @example.test receives real email, including the reminders the worker sends on its own schedule.");
    expect(text).toContain("Ignored in EMAIL_DEV_ALLOWLIST: @example.com");
    expect(text).toContain("List exact addresses instead.");
  });

  it("explains why a local production build is in dev mode", () => {
    const text = render(status({ devMode: { reason: "local_app_url", allowlistSize: 0, allowedDomains: [], ignoredDomains: [], youAllowlisted: false, autoSuppressed: "smtp" } }));
    expect(text).toContain("This is a production build, but APP_URL points at this computer");
    expect(text).not.toContain("Ignored in");
  });

  it("production: no dev-mode note", () => {
    const text = render(status({ driver: "smtp", devMode: null }));
    expect(text).not.toContain("Dev mode");
  });
});
