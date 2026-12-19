import "server-only";
import { env } from "../env";
import { AppError } from "../errors";
import { StaticKeyProvider, type KeyProvider } from "./envelope";

/**
 * Key material from env:
 *  VAULT_KEY_ID        current kid (e.g. "2026a")
 *  VAULT_PUBLIC_KEYS   JSON {"<kid>": "<base64 PEM>"} — given to web AND worker
 *  VAULT_PRIVATE_KEYS  JSON {"<kid>": "<base64 PEM>"} — given ONLY to the worker
 *
 * Even if a private key is present in the web env (dev convenience), it is only loaded
 * when KW_PROCESS=worker, so "the web process cannot read secrets" holds in every env.
 * Generate dev keys with `pnpm keys:dev`.
 */
function parseKeyMap(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  const obj = JSON.parse(raw) as Record<string, string>;
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, Buffer.from(v, "base64").toString("utf8")]));
}

let cached: KeyProvider | null = null;

export function keyProvider(): KeyProvider {
  if (cached) return cached;
  const e = env();
  const pubs = parseKeyMap(e.VAULT_PUBLIC_KEYS);
  if (!pubs[e.VAULT_KEY_ID]) {
    // A named, user-facing error (not INTERNAL): the screen says what is wrong; the operator's fix
    // stays in `cause` for the server log.
    throw new AppError("DOMAIN", "The key vault is not set up on this server, so keys can’t be saved yet. Ask whoever runs the server to add the vault keys.", {
      status: 503,
      cause: new Error("VAULT_PUBLIC_KEYS is missing the current VAULT_KEY_ID. Run `pnpm keys:dev` and update .env.local."),
    });
  }
  const isWorker = process.env.KW_PROCESS === "worker" || process.env.KW_PROCESS === "script";
  const privs = isWorker ? parseKeyMap(e.VAULT_PRIVATE_KEYS) : {};
  cached = new StaticKeyProvider(e.VAULT_KEY_ID, pubs, privs);
  return cached;
}

export function resetKeyProviderCache() {
  cached = null;
}
