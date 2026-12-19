import { z } from "zod";
import { EXT_DEV_EXTENSION_ID } from "@/contracts/ext";
import { APP_NAME } from "@/config/brand";

/**
 * Typed, validated environment. Parsed lazily on first access so that `next build`
 * and tooling can import modules without a full runtime environment. Every env var
 * any module needs is declared here and documented in `.env.example`.
 */
const bool = z
  .enum(["0", "1", "true", "false", ""])
  .optional()
  .transform((v) => v === "1" || v === "true");

/** Tri-state boolean: undefined when unset so a computed default can apply. */
const optionalBool = z
  .enum(["0", "1", "true", "false", ""])
  .optional()
  .transform((v) => (v === undefined || v === "" ? undefined : v === "1" || v === "true"));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  /**
   * Product name shown in titles, the shell, emails, documents and the Chrome extension (default
   * "Team Portal"). Read through `APP_NAME` in src/config/brand.ts; set it at build time too so
   * client bundles match. The company's own name lives in Settings, not here.
   */
  APP_NAME: z.string().optional(),
  DATABASE_URL: z.string().min(1).default("postgres://kw:kw@localhost:5433/kw_main"),
  PRICING_DATABASE_URL: z.string().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),

  BETTER_AUTH_SECRET: z.string().min(16).default("dev-only-insecure-secret-change-me-please"),
  BETTER_AUTH_URL: z.string().url().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /**
   * The organisation's Google Workspace domain (e.g. example.com). No default: unset or blank
   * means no primary-domain sign-ins, so only admin-approved alternate Google accounts can sign in.
   * Tolerant of "@domain", quotes, whitespace, "https://", trailing dots.
   */
  GOOGLE_WORKSPACE_DOMAIN: z
    .string()
    .optional()
    .transform((v) => {
      const t = (v ?? "")
        .trim()
        .replace(/^["']|["']$/g, "")
        .replace(/^https?:\/\//i, "")
        .replace(/^@/, "")
        .replace(/[\/.]+$/, "")
        .trim()
        .toLowerCase();
      return t === "" ? undefined : t;
    })
    .pipe(z.string().min(3).regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "GOOGLE_WORKSPACE_DOMAIN must be a bare domain like example.com").optional()),
  /**
   * First Super Admins on an empty production database, comma-separated; the FIRST address
   * becomes the Owner. Parsed by `parseBootstrapEmails` (platform/auth/gate.ts): a malformed
   * list is ignored (inert), never a startup crash.
   */
  BOOTSTRAP_SUPER_ADMIN_EMAILS: z.string().optional(),
  /** Single-address alias of BOOTSTRAP_SUPER_ADMIN_EMAILS (used only when the list is unset). */
  BOOTSTRAP_SUPER_ADMIN_EMAIL: z.string().optional(),
  DEV_LOGIN: bool,

  VAULT_KEY_ID: z.string().default("dev1"),
  VAULT_PUBLIC_KEYS: z.string().optional(),
  VAULT_PRIVATE_KEYS: z.string().optional(),

  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  STORAGE_LOCAL_DIR: z.string().default(".data/storage"),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().default("portal-private"),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool,

  // Outgoing email (see emailSettings() below and README "Email").
  EMAIL_DRIVER: z.enum(["auto", "smtp", "resend", "log"]).default("auto"),
  SMTP_HOST: z.string().default("smtp.gmail.com"),
  SMTP_PORT: z.coerce.number().int().positive().default(465),
  SMTP_SECURE: optionalBool,
  SMTP_USER: z.string().optional(),
  /** Alias of SMTP_USER. */
  GMAIL_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  /** Alias of SMTP_PASS (a Google app password). */
  GOOGLE_APP_PASS: z.string().optional(),
  /** OS login name on dev machines; only used as the SMTP user when it is an email address (Docker/VPS). */
  USER: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  /** Defaults to the SMTP user. Accepts "Name <address>" or a bare address. */
  EMAIL_FROM: z.string().optional(),
  /** Sender display name; defaults to APP_NAME. */
  EMAIL_FROM_NAME: z.string().optional(),
  EMAIL_REPLY_TO: z.string().optional(),
  /**
   * Development only: the recipients that may receive real email, comma-separated exact
   * addresses ("dev@example.com") or whole domains ("@example.com"). Real delivery in
   * development also needs an explicit EMAIL_DRIVER=smtp|resend; everything else is logged.
   * A domain entry for the seeded people's domain (SEED_EMAIL_DOMAIN or
   * GOOGLE_WORKSPACE_DOMAIN) is ignored: cron reminders would mail every seeded colleague.
   * Ignored in a real deployment (see `emailSettings().devGuard`).
   */
  EMAIL_DEV_ALLOWLIST: z.string().optional(),

  /**
   * Web Push (NOTIF-03), optional: generate a pair with `pnpm push:keys`. With either key
   * missing, push stays off and Settings → Notifications says so; in-app, toasts and desktop
   * notifications still work. VAPID_SUBJECT is a contact the push services can reach
   * ("mailto:ops@example.com" or an https URL).
   */
  VAPID_PUBLIC_KEY: z.string().trim().optional(),
  VAPID_PRIVATE_KEY: z.string().trim().optional(),
  VAPID_SUBJECT: z.string().trim().optional(),

  /**
   * The Chrome extension (EXT-01..11): the extension ids allowed to connect and to call
   * /api/ext/v1, comma- or space-separated (32 letters a–p each; e.g. the Web Store id and a
   * stable dev id). CORS answers only `chrome-extension://<id>` for these ids and the Connect page
   * hands codes only to them. Empty = the extension cannot connect (the API refuses browsers).
   */
  EXTENSION_IDS: z.string().optional(),
  /**
   * Let a production deployment (APP_URL not on this computer) list the development build's id
   * (EXT_DEV_EXTENSION_ID) in EXTENSION_IDS. Off by default: that id can be claimed by anyone who
   * loads an unpacked copy with the committed dev key. For a staging portal only.
   */
  EXT_ALLOW_DEV_ID: bool,

  CHROME_PATH: z
    .string()
    .default("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),

  AI_PROVIDER: z.enum(["anthropic", "openai", "gemini", "xai", "fake"]).default("fake"),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  AI_DEFAULT_MODEL: z.string().default("claude-opus-5-5"),
  /**
   * Allow the credential chain's "OpenAI-/Anthropic-compatible endpoint" type (a corporate proxy at
   * an admin-set base URL, internal addresses allowed). Off by default: only the four providers'
   * own APIs are reachable until the operator turns this on.
   */
  AI_COMPATIBLE_ENDPOINTS: bool,

  /**
   * Separate origin that serves sandboxed demos (DEMO-02). Its HOSTNAME must differ from APP_URL's: cookies
   * are not isolated by port, so "localhost:3001" would still receive the portal session cookie. Point it at
   * the same app (e.g. demos.example.com in production; *.localhost resolves to loopback in dev).
   */
  DEMO_ORIGIN: z.string().url().default("http://demos.localhost:3000"),
  /** Honour X-Forwarded-Host on the demo frame route. Set only behind a trusted reverse proxy that sets it. */
  DEMO_TRUST_FORWARDED_HOST: bool,
  /**
   * Number of trusted reverse proxies in front of the app (Caddy/Traefik = 1). The client IP used for
   * audit rows, sign-in attempts, sessions, share acknowledgements and share rate limits is the
   * X-Forwarded-For entry this many places from the right (src/platform/http/client-ip.ts). 0 (default)
   * trusts no forwarding header: client IPs are unknown and share rate limits fall back to shared buckets.
   */
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal", "silent"]).default("info"),
});

export type Env = z.infer<typeof schema>;
/** Exposed for unit tests of individual field transforms. */
export const envSchemaForTests = schema;

let cached: Env | undefined;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${issues}`);
  }
  if (parsed.data.NODE_ENV === "production") {
    if (parsed.data.BETTER_AUTH_SECRET.startsWith("dev-only")) {
      throw new Error("BETTER_AUTH_SECRET must be set in production");
    }
  }
  // Production refuses to start with a demo origin that would share the portal's cookies. Elsewhere the
  // demo frame route fails closed with the same message (a dev setup keeps working without demos).
  const demoProblem = demoOriginProblem(parsed.data.DEMO_ORIGIN, parsed.data.APP_URL);
  if (demoProblem && parsed.data.NODE_ENV === "production") throw new Error(`Invalid environment: ${demoProblem}`);
  if (demoProblem) console.warn(`[env] ${demoProblem} Demos will not be served until this is fixed.`);
  const devIdProblem = extensionDevIdProblem(parsed.data);
  if (devIdProblem) throw new Error(`Invalid environment: ${devIdProblem}`);
  if (parsed.data.NODE_ENV === "production" && parsed.data.TRUSTED_PROXY_HOPS === 0) {
    console.warn(
      "[env] TRUSTED_PROXY_HOPS=0: no X-Forwarded-For entry is trusted, so client IPs are not recorded and share-link rate limits are shared by every visitor. Set it to the number of reverse proxies in front of the app (1 for Caddy or Traefik).",
    );
  }
  cached = parsed.data;
  return cached;
}

/**
 * DEMO_ORIGIN must not share a hostname with APP_URL (DEMO-02): browsers send host cookies to every port of a
 * host, so a same-hostname demo origin would receive the portal session cookie. Returns the problem or null.
 */
export function demoOriginProblem(demoOrigin: string, appUrl: string): string | null {
  const demoHost = new URL(demoOrigin).hostname.toLowerCase();
  const appHost = new URL(appUrl).hostname.toLowerCase();
  return demoHost === appHost
    ? `DEMO_ORIGIN (${demoOrigin}) must use a different hostname from APP_URL (${appUrl}); for example demos.localhost in development or demos.<your domain> in production.`
    : null;
}

/**
 * A real production deployment must not accept the development extension id: its manifest key is
 * public, so any unpacked copy gets that id. Allowed when APP_URL is this computer (a production
 * build tried locally) or with EXT_ALLOW_DEV_ID=1. Returns the problem or null.
 */
export function extensionDevIdProblem(e: Pick<Env, "NODE_ENV" | "APP_URL" | "EXTENSION_IDS" | "EXT_ALLOW_DEV_ID">): string | null {
  if (e.NODE_ENV !== "production" || e.EXT_ALLOW_DEV_ID || isLocalAppUrl(e.APP_URL)) return null;
  const ids = (e.EXTENSION_IDS ?? "").toLowerCase().split(/[\s,;]+/);
  return ids.includes(EXT_DEV_EXTENSION_ID)
    ? `EXTENSION_IDS lists the development build's id (${EXT_DEV_EXTENSION_ID}), which anyone can claim with an unpacked copy. Remove it, or set EXT_ALLOW_DEV_ID=1 for a staging portal.`
    : null;
}

/** For tests only. */
export function resetEnvCache() {
  cached = undefined;
}

export const isProduction = () => process.env.NODE_ENV === "production";

// ---------------------------------------------------------------------------
// Outgoing email settings
// ---------------------------------------------------------------------------

export type EmailDriver = "smtp" | "resend" | "log";

export interface EmailSettings {
  driver: EmailDriver;
  /** False when an explicitly chosen driver lacks credentials. */
  configured: boolean;
  /** Which variable the SMTP user came from (never the value of the password). */
  userSource: "SMTP_USER" | "GMAIL_USER" | "USER" | null;
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    user: string | null;
    /** Whitespace-stripped app password. Never log or return this to a client. */
    pass: string | null;
  };
  resendApiKey: string | null;
  from: { name: string; address: string };
  replyTo: string | null;
  /**
   * Development delivery guard; null only for a real deployment. Set when NODE_ENV is not
   * "production", AND when it is but APP_URL points at this computer (localhost, *.localhost,
   * a loopback IP): a production build tried on a developer machine against the seeded
   * database. While set, `deliverEmail` only hands a message to SMTP/Resend when the driver
   * was chosen explicitly and the recipient is on EMAIL_DEV_ALLOWLIST, and `notify()` stores
   * every other email as `logged` without queueing a send job.
   */
  devGuard: {
    /** Why the guard applies: a non-production process, or a production build on localhost. */
    reason: "non_production" | "local_app_url";
    /** Parsed EMAIL_DEV_ALLOWLIST: lower-cased exact addresses and "@domain" entries. */
    allowlist: string[];
    /**
     * "@domain" entries dropped from the allowlist because they cover the seeded people
     * (the seed domain or GOOGLE_WORKSPACE_DOMAIN): worker cron jobs (EOD reminders, leave
     * escalations, checklist reminders) would otherwise mail every seeded colleague.
     */
    ignoredDomains: string[];
    /** EMAIL_DRIVER=auto found credentials for this driver but resolved to log (guarded). */
    autoSuppressed: "smtp" | "resend" | null;
  } | null;
}

/**
 * Domain of every seeded person (src/platform/seed/base.ts and the module seeds). A
 * development "@domain" allowlist entry for it, or for GOOGLE_WORKSPACE_DOMAIN, is ignored.
 */
export const SEED_EMAIL_DOMAIN = "example.com";

/** Does `url` point at this computer (localhost, *.localhost, 127.0.0.0/8, ::1, 0.0.0.0)? */
export function isLocalAppUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  host = host.replace(/^\[|\]$/g, "");
  return host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "0.0.0.0" || /^127(?:\.\d{1,3}){3}$/.test(host);
}

/**
 * Split a parsed allowlist into the entries kept and the "@domain" entries ignored because
 * they cover the seeded people. Exact addresses on those domains are kept.
 */
export function guardedAllowlist(entries: readonly string[], workspaceDomain: string | undefined | null): { allowlist: string[]; ignoredDomains: string[] } {
  const protectedDomains = new Set([`@${SEED_EMAIL_DOMAIN}`]);
  const ws = workspaceDomain?.trim().toLowerCase().replace(/^@/, "");
  if (ws) protectedDomains.add(`@${ws}`);
  const allowlist: string[] = [];
  const ignoredDomains: string[] = [];
  for (const entry of entries) (protectedDomains.has(entry) ? ignoredDomains : allowlist).push(entry);
  return { allowlist, ignoredDomains };
}

/**
 * Last-resort sender when neither EMAIL_FROM nor an SMTP user is set (Resend without EMAIL_FROM).
 * A reserved, undeliverable domain: set EMAIL_FROM to an address on your own verified domain.
 */
const FALLBACK_FROM = "portal@example.invalid";

/** Product name from a parsed env (APP_NAME), falling back to the build-time brand default. */
export function appNameFrom(e: Pick<Env, "APP_NAME">): string {
  return e.APP_NAME?.trim() || APP_NAME;
}

/** "Name <a@b.c>" or "a@b.c" → parts (no validation beyond shape; header safety is enforced at send). */
export function parseMailbox(value: string): { name: string | null; address: string } {
  const m = /^\s*(?:"?([^"<]*?)"?\s*)?<\s*([^<>\s]+)\s*>\s*$/.exec(value);
  if (m) return { name: m[1]?.trim() || null, address: m[2]! };
  return { name: null, address: value.trim() };
}

/**
 * Parse EMAIL_DEV_ALLOWLIST: comma/whitespace separated, lower-cased. Keeps exact addresses
 * ("a@b.co") and domain entries ("@b.co"); drops anything else (wildcards, bare words) so a
 * typo can never widen the list.
 */
export function parseEmailAllowlist(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const out = new Set<string>();
  for (const part of raw.split(/[\s,;]+/)) {
    const v = part.trim().toLowerCase();
    if (!v) continue;
    // Optional local part, then "@" and a dotted domain: "a@b.co" or "@b.co".
    if (/^[^@\s*]*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(v)) out.add(v);
  }
  return [...out];
}

/** Is `address` on a parsed allowlist (exact address, or its exact domain as "@domain")? */
export function isAllowlistedAddress(address: string, allowlist: readonly string[]): boolean {
  const a = address.trim().toLowerCase();
  const at = a.lastIndexOf("@");
  if (at <= 0) return false;
  return allowlist.includes(a) || allowlist.includes(a.slice(at));
}

/**
 * Resolve the active email driver and its settings from a parsed env. Pure (tests pass a
 * hand-built env). Rules:
 * - SMTP user = SMTP_USER || GMAIL_USER || USER, but USER only when it looks like an email
 *   address: on macOS/Linux shells USER is the OS login name ("jdoe") and wins over
 *   .env files, while inside Docker/VPS it is whatever the env file set.
 * - Password = SMTP_PASS || GOOGLE_APP_PASS with ALL whitespace removed (Google shows app
 *   passwords as four groups of four).
 * - EMAIL_DRIVER=auto: smtp when user+pass resolve, else resend when RESEND_API_KEY, else log.
 *   Outside production (NODE_ENV !== "production"), and in a production build whose APP_URL is
 *   localhost, auto ALWAYS resolves to log, so a developer's real credentials in .env.local
 *   never mail seeded people; see `devGuard`.
 *   An explicit driver is kept even when its credentials are missing (`configured: false`):
 *   sends then fail visibly instead of silently falling back to logging.
 */
export function emailSettings(e: Env = env()): EmailSettings {
  const clean = (v: string | undefined) => {
    const t = v?.trim();
    return t ? t : null;
  };
  let user: string | null = null;
  let userSource: EmailSettings["userSource"] = null;
  if (clean(e.SMTP_USER)) {
    user = clean(e.SMTP_USER);
    userSource = "SMTP_USER";
  } else if (clean(e.GMAIL_USER)) {
    user = clean(e.GMAIL_USER);
    userSource = "GMAIL_USER";
  } else if (clean(e.USER)?.includes("@")) {
    user = clean(e.USER);
    userSource = "USER";
  }
  // Empty placeholders (`SMTP_PASS=`) fall through to the next variable, like the user lookup.
  const rawPass = clean(e.SMTP_PASS) ?? clean(e.GOOGLE_APP_PASS) ?? "";
  const pass = rawPass.replace(/\s+/g, "") || null;
  const resendApiKey = clean(e.RESEND_API_KEY);

  const smtpReady = Boolean(user && pass);
  const production = e.NODE_ENV === "production";
  // A production build whose APP_URL is this computer is a developer machine, not a deployment.
  const guarded = !production || isLocalAppUrl(e.APP_URL);
  const autoPick: EmailDriver = smtpReady ? "smtp" : resendApiKey ? "resend" : "log";
  const driver: EmailDriver = e.EMAIL_DRIVER === "auto" ? (guarded ? "log" : autoPick) : e.EMAIL_DRIVER;
  const configured = driver === "log" || (driver === "smtp" ? smtpReady : Boolean(resendApiKey));

  const configuredFrom = clean(e.EMAIL_FROM);
  const parsed = configuredFrom ? parseMailbox(configuredFrom) : null;
  const address = parsed?.address || user || FALLBACK_FROM;
  const name = parsed?.name || e.EMAIL_FROM_NAME?.trim() || appNameFrom(e);

  return {
    driver,
    configured,
    userSource,
    smtp: {
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      secure: e.SMTP_SECURE ?? e.SMTP_PORT === 465,
      user,
      pass,
    },
    resendApiKey,
    from: { name, address },
    replyTo: clean(e.EMAIL_REPLY_TO),
    devGuard: guarded
      ? {
          reason: production ? "local_app_url" : "non_production",
          ...guardedAllowlist(parseEmailAllowlist(e.EMAIL_DEV_ALLOWLIST), e.GOOGLE_WORKSPACE_DOMAIN),
          autoSuppressed: e.EMAIL_DRIVER === "auto" && autoPick !== "log" ? autoPick : null,
        }
      : null,
  };
}
