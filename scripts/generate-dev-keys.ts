/**
 * Generate an RSA-3072 key pair for envelope encryption and print .env lines.
 *   pnpm keys:dev            → prints VAULT_KEY_ID / VAULT_PUBLIC_KEYS / VAULT_PRIVATE_KEYS
 *   pnpm keys:dev --write    → also appends them to .env.local if absent
 * In production give VAULT_PRIVATE_KEYS ONLY to the worker container.
 */
import { generateKeyPairSync } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const kid = `dev${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`;
const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 3072,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const lines = [
  `VAULT_KEY_ID=${kid}`,
  `VAULT_PUBLIC_KEYS='${JSON.stringify({ [kid]: b64(publicKey) })}'`,
  `VAULT_PRIVATE_KEYS='${JSON.stringify({ [kid]: b64(privateKey) })}'`,
];

if (process.argv.includes("--write")) {
  const file = ".env.local";
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (/^VAULT_PUBLIC_KEYS=\S+/m.test(current)) {
    console.log(".env.local already has VAULT keys; not overwriting.");
  } else {
    // Drop empty placeholders copied from .env.example, then append the generated keys.
    const cleaned = current.replace(/^VAULT_(KEY_ID|PUBLIC_KEYS|PRIVATE_KEYS)=\s*$/gm, "").replace(/\n{3,}/g, "\n\n");
    if (cleaned !== current) writeFileSync(file, cleaned);
    appendFileSync(file, `\n# Envelope encryption keys (generated ${new Date().toISOString()})\n${lines.join("\n")}\n`);
    console.log(`Appended VAULT keys (kid ${kid}) to .env.local`);
  }
} else {
  console.log(lines.join("\n"));
}
