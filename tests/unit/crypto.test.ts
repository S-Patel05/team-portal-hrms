import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DecryptionUnavailableError,
  StaticKeyProvider,
  TamperedCiphertextError,
  decryptValue,
  encryptValue,
  maskLast4,
  last4Of,
  reencryptValue,
} from "@/platform/crypto/envelope";

function pair() {
  return generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
}

const k1 = pair();
const worker = new StaticKeyProvider("k1", { k1: k1.publicKey }, { k1: k1.privateKey });
const web = new StaticKeyProvider("k1", { k1: k1.publicKey });

describe("envelope encryption", () => {
  const aad = "employee:0192f-test:bank_account";
  const iban = "PK84RVST0001010100007890";

  it("round-trips in the worker", () => {
    const enc = encryptValue(iban, aad, worker);
    expect(enc.ct).not.toContain(iban);
    expect(decryptValue(enc, aad, worker).toString("utf8")).toBe(iban);
  });

  it("lets the web process encrypt but never decrypt", () => {
    const enc = encryptValue(iban, aad, web);
    expect(web.canUnwrap()).toBe(false);
    expect(() => decryptValue(enc, aad, web)).toThrow(DecryptionUnavailableError);
    expect(decryptValue(enc, aad, worker).toString("utf8")).toBe(iban);
  });

  it("uses a fresh DEK and IV per record", () => {
    const a = encryptValue(iban, aad, worker);
    const b = encryptValue(iban, aad, worker);
    expect(a.iv).not.toBe(b.iv);
    expect(a.wdek).not.toBe(b.wdek);
    expect(a.ct).not.toBe(b.ct);
  });

  it("detects tampered ciphertext, tag, IV and wrapped key", () => {
    const enc = encryptValue(iban, aad, worker);
    const flip = (b64: string) => {
      const buf = Buffer.from(b64, "base64");
      buf[0] ^= 0x01;
      return buf.toString("base64");
    };
    expect(() => decryptValue({ ...enc, ct: flip(enc.ct) }, aad, worker)).toThrow(TamperedCiphertextError);
    expect(() => decryptValue({ ...enc, tag: flip(enc.tag) }, aad, worker)).toThrow(TamperedCiphertextError);
    expect(() => decryptValue({ ...enc, iv: flip(enc.iv) }, aad, worker)).toThrow(TamperedCiphertextError);
    expect(() => decryptValue({ ...enc, wdek: flip(enc.wdek) }, aad, worker)).toThrow(TamperedCiphertextError);
  });

  it("binds ciphertext to its context (AAD): rows cannot be swapped", () => {
    const enc = encryptValue(iban, aad, worker);
    expect(() => decryptValue(enc, "employee:someone-else:bank_account", worker)).toThrow(TamperedCiphertextError);
  });

  it("rejects an envelope with a different key id label", () => {
    const enc = encryptValue(iban, aad, worker);
    expect(() => decryptValue({ ...enc, kid: "nope" }, aad, worker)).toThrow();
  });

  it("re-encrypts under a rotated key without exposing plaintext", () => {
    const k2 = pair();
    const old = encryptValue(iban, aad, worker);
    const rotated = new StaticKeyProvider("k2", { k1: k1.publicKey, k2: k2.publicKey }, { k1: k1.privateKey, k2: k2.privateKey });
    const fresh = reencryptValue(old, aad, rotated);
    expect(fresh.kid).toBe("k2");
    expect(decryptValue(fresh, aad, rotated).toString("utf8")).toBe(iban);
  });

  it("masks to the last four", () => {
    expect(last4Of("PK36 MEZN 0001 0101 0456 7890")).toBe("7890");
    expect(maskLast4("7890")).toBe("•••• 7890");
    expect(maskLast4(null)).toBe("Not on file");
  });
});
