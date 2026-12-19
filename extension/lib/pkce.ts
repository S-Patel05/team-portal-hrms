/** PKCE (RFC 7636, S256) and the Connect `state`, with Web Crypto only. */

export function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomToken(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

/** 32 random bytes → 43 characters, inside RFC 7636's 43–128 range. */
export function createVerifier(): string {
  return randomToken(32);
}

/** base64url(SHA-256(verifier)): always 43 characters. */
export async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/** Opaque value checked when the code comes back from the portal page. */
export function createState(): string {
  return randomToken(24);
}
