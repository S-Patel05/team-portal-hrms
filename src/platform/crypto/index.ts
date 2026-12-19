import "server-only";
import { decryptValue, encryptValue, last4Of, maskLast4, type EncryptedValue } from "./envelope";
import { keyProvider } from "./keys";

export { maskLast4, last4Of, type EncryptedValue };
export { DecryptionUnavailableError, TamperedCiphertextError } from "./envelope";

/** Encrypt a field value bound to its context. Works in web and worker. */
export function encryptField(plaintext: string, aad: string): EncryptedValue {
  return encryptValue(plaintext, aad, keyProvider());
}

/**
 * Decrypt a field value. Only succeeds in the worker (or scripts); throws
 * DecryptionUnavailableError in the web process. Callers must audit before use.
 */
export function decryptField(value: EncryptedValue, aad: string): string {
  const buf = decryptValue(value, aad, keyProvider());
  try {
    return buf.toString("utf8");
  } finally {
    buf.fill(0);
  }
}

/** Standard AAD for an employee field. */
export const employeeFieldAad = (employeeId: string, field: string) => `employee:${employeeId}:${field}`;
