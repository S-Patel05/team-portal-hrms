/**
 * End-to-end sealing for payout reveals (ORG-09). Uses WebCrypto only, so the same code runs
 * in the browser (recipient) and in the worker (sealer). CLIENT-SAFE.
 *
 *   browser: createRevealKeyPair() → send publicKey (base64 raw P-256 point)
 *   worker:  sealForRecipient(plaintext, publicKey, aad) → { epk, iv, ct }
 *   browser: openSealed(sealed, privateKey, aad) → plaintext
 *
 * ECDH P-256 with a fresh ephemeral key per seal, AES-256-GCM with the request id as AAD.
 * The web process only relays ciphertext it cannot open.
 */
export interface SealedValue {
  epk: string;
  iv: string;
  ct: string;
}

const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;

function subtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle) throw new Error("WebCrypto is not available in this environment");
  return c.subtle;
}

function toB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Validate an incoming base64 raw P-256 public key (65 bytes, uncompressed). */
export function isRevealPublicKey(b64: string): boolean {
  try {
    const raw = fromB64(b64);
    return raw.length === 65 && raw[0] === 0x04;
  } catch {
    return false;
  }
}

export async function createRevealKeyPair(): Promise<{ publicKey: string; privateKey: CryptoKey }> {
  const pair = (await subtle().generateKey(ECDH, false, ["deriveKey"])) as CryptoKeyPair;
  const raw = await subtle().exportKey("raw", pair.publicKey);
  return { publicKey: toB64(raw), privateKey: pair.privateKey };
}

async function aesKey(privateKey: CryptoKey, publicKey: CryptoKey, usage: KeyUsage): Promise<CryptoKey> {
  return subtle().deriveKey({ name: "ECDH", public: publicKey }, privateKey, { name: "AES-GCM", length: 256 }, false, [usage]);
}

export async function sealForRecipient(plaintext: string, recipientPublicKey: string, aad: string): Promise<SealedValue> {
  const recipient = await subtle().importKey("raw", fromB64(recipientPublicKey), ECDH, false, []);
  const eph = (await subtle().generateKey(ECDH, true, ["deriveKey"])) as CryptoKeyPair;
  const key = await aesKey(eph.privateKey, recipient, "encrypt");
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle().encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, enc.encode(plaintext));
  const epk = await subtle().exportKey("raw", eph.publicKey);
  return { epk: toB64(epk), iv: toB64(iv), ct: toB64(ct) };
}

export async function openSealed(sealed: SealedValue, privateKey: CryptoKey, aad: string): Promise<string> {
  const epk = await subtle().importKey("raw", fromB64(sealed.epk), ECDH, false, []);
  const key = await aesKey(privateKey, epk, "decrypt");
  const pt = await subtle().decrypt({ name: "AES-GCM", iv: fromB64(sealed.iv), additionalData: enc.encode(aad) }, key, fromB64(sealed.ct));
  return dec.decode(pt);
}

/** Group an account number for reading: "PK36 MEZN 0001 0101 0456 7890". */
export function groupAccountNumber(v: string): string {
  return v.replace(/(.{4})/g, "$1 ").trim();
}
