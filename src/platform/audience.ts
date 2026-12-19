/**
 * Structural pricing seam (ARCHITECTURE §2 "typed audience views", PROP-04/05).
 * Renderers (HTML/PDF/DOCX/text), SSE payload builders and AI-context builders accept an
 * `AudienceView<K, T>` — they never receive a DB handle and cannot fetch pricing. Only
 * the documents/proposals modules mint views (via `asAudienceView`) after deciding, from
 * the ACTOR's permissions (never a caller flag), whether pricing is included.
 */
export type AudienceKind = "manager" | "internal" | "reviewer" | "client";

declare const audienceBrand: unique symbol;

export type AudienceView<K extends AudienceKind, T> = T & { readonly [audienceBrand]: K };

/** Mint a view. Call ONLY from the module that applied the audience's redaction rules. */
export function asAudienceView<K extends AudienceKind, T extends object>(kind: K, value: T): AudienceView<K, T> {
  return Object.freeze({ ...value, audience: kind }) as unknown as AudienceView<K, T>;
}

/** Audiences that may ever contain pricing. `client` only with pricing.share_external (audited). */
export const PRICED_AUDIENCES: readonly AudienceKind[] = ["manager"];
