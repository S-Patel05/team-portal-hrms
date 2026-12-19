import "server-only";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { env } from "@/platform/env";

/** 256-bit random, URL-safe. Shown once; only `hashToken(token)` is stored. */
export function newShareToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(`kw-share-v1:${token}`).digest("hex");
}

/** Cheap shape check before touching the database (43 base64url chars). */
export function looksLikeToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}

export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}

/** 6-digit email code and its keyed hash (pepper = auth secret). */
export function newEmailCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hashEmailCode(linkId: string, email: string, code: string): string {
  return createHmac("sha256", env().BETTER_AUTH_SECRET).update(`kw-share-code:${linkId}:${email.toLowerCase()}:${code}`).digest("hex");
}

/** Views are logged with a peppered IP hash, never the raw address. */
export function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  return createHmac("sha256", env().BETTER_AUTH_SECRET).update(`kw-share-ip:${ip}`).digest("hex").slice(0, 32);
}
