/**
 * One-off: make a manifest `key` for development builds so the unpacked extension always gets the
 * same id (the portal's EXTENSION_IDS lists it). Only the PUBLIC key goes in the manifest; the
 * private key is not needed to load an unpacked extension, so it is never written anywhere.
 *
 *   node scripts/make-dev-key.mjs            → prints the key and the id it gives
 *   node scripts/make-dev-key.mjs <base64>   → prints the id an existing key gives
 */
import { createHash, generateKeyPairSync } from "node:crypto";

/** Chrome's id: the first 32 hex digits of SHA-256(DER public key), with 0-f mapped to a-p. */
export function extensionIdFromKey(base64Der) {
  const hex = createHash("sha256").update(Buffer.from(base64Der, "base64")).digest("hex").slice(0, 32);
  return [...hex].map((c) => String.fromCharCode("a".charCodeAt(0) + parseInt(c, 16))).join("");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let key = process.argv[2];
  if (!key) {
    const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "der" }, privateKeyEncoding: { type: "pkcs8", format: "der" } });
    key = Buffer.from(publicKey).toString("base64");
  }
  console.log(JSON.stringify({ key, id: extensionIdFromKey(key) }, null, 2));
}
