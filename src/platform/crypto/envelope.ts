/**
 * Envelope encryption (SUMMARY decision #7, ARCHITECTURE §5.2, PITFALLS F1).
 *  - Per-record random 256-bit DEK, AES-256-GCM, 96-bit random IV, 128-bit tag.
 *  - AAD binds the ciphertext to its context ("employee:<id>:bank_account") so rows
 *    cannot be swapped.
 *  - The DEK is wrapped with RSA-OAEP-SHA256 to a PUBLIC key. The web process can encrypt
 *    (write) but only the worker, which holds the private key, can decrypt (read).
 *  - `kid` supports rotation: new writes use the current key; a rewrap job can re-wrap DEKs.
 *
 * Pure Node crypto (no server-only import) so it is unit-testable.
 */
import { constants, createCipheriv, createDecipheriv, privateDecrypt, publicEncrypt, randomBytes } from "node:crypto";

export const ENVELOPE_ALG = "A256GCM+RSA-OAEP-256";

export interface EncryptedValue {
  v: 1;
  alg: string;
  kid: string;
  iv: string; // base64
  tag: string; // base64
  ct: string; // base64
  wdek: string; // base64 wrapped DEK
}

/** Key provider: wrap needs only a public key; unwrap needs the private key (worker only). */
export interface KeyProvider {
  currentKeyId(): string;
  wrapDek(dek: Buffer, kid: string): Buffer;
  unwrapDek(wrapped: Buffer, kid: string): Buffer;
  canUnwrap(): boolean;
}

export class DecryptionUnavailableError extends Error {
  constructor() {
    super("This process cannot decrypt secrets (no private key). Decryption happens in the worker.");
    this.name = "DecryptionUnavailableError";
  }
}

export class TamperedCiphertextError extends Error {
  constructor(message = "Ciphertext failed authentication") {
    super(message);
    this.name = "TamperedCiphertextError";
  }
}

/** PEM key pairs keyed by kid. Private keys are optional (absent in the web process). */
export class StaticKeyProvider implements KeyProvider {
  constructor(
    private readonly kid: string,
    private readonly publicKeys: Record<string, string>,
    private readonly privateKeys: Record<string, string> = {},
  ) {
    if (!publicKeys[kid]) throw new Error(`No public key for current kid "${kid}"`);
  }
  currentKeyId() {
    return this.kid;
  }
  canUnwrap() {
    return Object.keys(this.privateKeys).length > 0;
  }
  wrapDek(dek: Buffer, kid: string): Buffer {
    const pub = this.publicKeys[kid];
    if (!pub) throw new Error(`Unknown key id ${kid}`);
    return publicEncrypt({ key: pub, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, dek);
  }
  unwrapDek(wrapped: Buffer, kid: string): Buffer {
    const priv = this.privateKeys[kid];
    if (!priv) throw new DecryptionUnavailableError();
    try {
      return privateDecrypt({ key: priv, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, wrapped);
    } catch {
      throw new TamperedCiphertextError("Wrapped key could not be unwrapped");
    }
  }
}

export function encryptValue(plaintext: string | Buffer, aad: string, keys: KeyProvider): EncryptedValue {
  const kid = keys.currentKeyId();
  const dek = randomBytes(32);
  const iv = randomBytes(12);
  try {
    const cipher = createCipheriv("aes-256-gcm", dek, iv);
    cipher.setAAD(Buffer.from(`${ENVELOPE_ALG}|${kid}|${aad}`, "utf8"));
    const data = typeof plaintext === "string" ? Buffer.from(plaintext, "utf8") : plaintext;
    const ct = Buffer.concat([cipher.update(data), cipher.final()]);
    const tag = cipher.getAuthTag();
    const wdek = keys.wrapDek(dek, kid);
    return {
      v: 1,
      alg: ENVELOPE_ALG,
      kid,
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      ct: ct.toString("base64"),
      wdek: wdek.toString("base64"),
    };
  } finally {
    dek.fill(0);
  }
}

export function decryptValue(value: EncryptedValue, aad: string, keys: KeyProvider): Buffer {
  if (value.v !== 1 || value.alg !== ENVELOPE_ALG) throw new TamperedCiphertextError("Unsupported envelope");
  const dek = keys.unwrapDek(Buffer.from(value.wdek, "base64"), value.kid);
  try {
    const decipher = createDecipheriv("aes-256-gcm", dek, Buffer.from(value.iv, "base64"));
    decipher.setAAD(Buffer.from(`${ENVELOPE_ALG}|${value.kid}|${aad}`, "utf8"));
    decipher.setAuthTag(Buffer.from(value.tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(value.ct, "base64")), decipher.final()]);
  } catch (err) {
    if (err instanceof DecryptionUnavailableError) throw err;
    throw new TamperedCiphertextError();
  } finally {
    dek.fill(0);
  }
}

/** Key rotation: re-encrypt under the current kid (worker only; plaintext never leaves). */
export function reencryptValue(value: EncryptedValue, aad: string, keys: KeyProvider): EncryptedValue {
  if (value.kid === keys.currentKeyId()) return value;
  const plain = decryptValue(value, aad, keys);
  try {
    return encryptValue(plain, aad, keys);
  } finally {
    plain.fill(0);
  }
}

/** Mask all but the last 4 characters: "PK36MEZN0001…" → "•••• 4321". */
export function maskLast4(last4: string | null | undefined): string {
  return last4 ? `•••• ${last4}` : "Not on file";
}

export function last4Of(value: string): string {
  const compact = value.replace(/\s+/g, "");
  return compact.slice(-4);
}
