/**
 * Token material for connected browsers (EXT-01). Pure and server-side only: 32 random bytes,
 * base64url, behind a type prefix (`kwx_at_` access, `kwx_rt_` refresh, `kwx_ac_` connect
 * code). Only a domain-separated SHA-256 hash is ever stored; 256 bits of randomness make a
 * keyed hash unnecessary (same rule as share links).
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { EXT_TOKEN_PREFIX } from "@/contracts/ext";

export type TokenKind = keyof typeof EXT_TOKEN_PREFIX;

export function hashToken(token: string): string {
  return createHash("sha256").update(`kw-ext-v1:${token}`).digest("hex");
}

export function mintToken(kind: TokenKind): { token: string; hash: string } {
  const token = `${EXT_TOKEN_PREFIX[kind]}${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashToken(token) };
}

/** The token's kind from its prefix, or null for anything else (never a Better Auth session token). */
export function tokenKind(token: string): TokenKind | null {
  for (const [kind, prefix] of Object.entries(EXT_TOKEN_PREFIX) as [TokenKind, string][]) {
    if (token.startsWith(prefix) && /^[A-Za-z0-9_-]{43}$/.test(token.slice(prefix.length))) return kind;
  }
  return null;
}

/** PKCE S256: base64url(sha256(verifier)). */
export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/** Constant-time check that `verifier` hashes to `challenge` (RFC 7636 §4.6). */
export function verifyPkce(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const a = Buffer.from(pkceChallenge(verifier));
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The `Authorization: Bearer …` value, or null. */
export function bearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(header);
  return m ? m[1]! : null;
}
