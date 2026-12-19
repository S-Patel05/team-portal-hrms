/**
 * `pnpm email:verify` — check outgoing email settings without sending anything.
 * Loads configuration through the app env loader, then for SMTP connects, upgrades TLS and
 * authenticates (`transporter.verify()`). Prints only the driver, ok/failed and a sanitized
 * reason; never credentials. Exit code 0 = ok, 1 = failed.
 */
import { emailSettings } from "@/platform/env";
import { closeSmtpTransport, verifyEmailTransport } from "@/platform/email";

async function main() {
  const settings = emailSettings();
  const res = await verifyEmailTransport(settings);
  closeSmtpTransport();
  const where = settings.driver === "smtp" ? ` ${settings.smtp.host}:${settings.smtp.port}` : "";
  const user = settings.driver === "smtp" && settings.userSource ? ` (user from ${settings.userSource})` : "";
  console.log(`email:verify driver=${res.driver}${where}${user}`);
  console.log(res.ok ? `ok: ${res.reason}` : `failed: ${res.reason}`);
  if (!res.ok && settings.driver === "smtp" && settings.smtp.user && settings.from.address.toLowerCase() !== settings.smtp.user.toLowerCase()) {
    // Shown even when sign-in fails; the verify reason only mentions it after a successful login.
    console.log("note: EMAIL_FROM is not the SMTP mailbox; Gmail rewrites From unless it is a verified \"Send mail as\" alias (unset EMAIL_FROM to send as the mailbox).");
  }
  process.exit(res.ok ? 0 : 1);
}

main().catch((err: unknown) => {
  // env() validation errors list variable names and rule messages only (never values).
  const message = err instanceof Error && err.message.startsWith("Invalid environment:") ? err.message : err instanceof Error ? err.name : "unexpected error";
  console.log(`failed: ${message}`);
  process.exit(1);
});
