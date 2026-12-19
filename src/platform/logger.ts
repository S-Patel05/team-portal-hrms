import pino from "pino";

/**
 * Central logger with secret redaction (PITFALLS F2). Never log request bodies of
 * secret-bearing routes; never log presigned URLs (query strings are scrubbed).
 */
const REDACT_PATHS = [
  "password",
  "*.password",
  "token",
  "*.token",
  "secret",
  "*.secret",
  "apiKey",
  "*.apiKey",
  "api_key",
  "*.api_key",
  "authorization",
  "*.authorization",
  "headers.authorization",
  "headers.cookie",
  "*.headers.authorization",
  "*.headers.cookie",
  "cookie",
  "*.cookie",
  "x-api-key",
  "*['x-api-key']",
  "accessToken",
  "*.accessToken",
  "refreshToken",
  "*.refreshToken",
  "idToken",
  "*.idToken",
  "privateKey",
  "*.privateKey",
  "iban",
  "*.iban",
  "accountNumber",
  "*.accountNumber",
];

const SECRET_QUERY = /([?&](?:X-Amz-[A-Za-z-]+|sig|signature|token|key|code)=)[^&\s"]+/gi;

export function scrubString(value: string): string {
  return value
    .replace(SECRET_QUERY, "$1[REDACTED]")
    .replace(/sk-ant-[A-Za-z0-9_-]{8,}/g, "sk-ant-[REDACTED]")
    .replace(/sk-[A-Za-z0-9_-]{20,}/g, "sk-[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]");
}

export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "silent" : "info"),
  redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
  base: { app: "portal", proc: process.env.KW_PROCESS ?? "web" },
  hooks: {
    logMethod(args, method) {
      const scrubbed = args.map((a) => (typeof a === "string" ? scrubString(a) : a));
      return method.apply(this, scrubbed as Parameters<typeof method>);
    },
  },
  serializers: {
    err: (err: unknown) => {
      const e = pino.stdSerializers.err(err as Error);
      if (e && typeof e.message === "string") e.message = scrubString(e.message);
      if (e && typeof e.stack === "string") e.stack = scrubString(e.stack);
      return e;
    },
  },
});

export type Logger = typeof logger;
