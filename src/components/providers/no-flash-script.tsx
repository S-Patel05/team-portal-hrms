"use client";

/**
 * An inline script that only matters in the server HTML (it runs before first paint). When a
 * boundary (403, 404, error) re-renders the root layout on the client, React 19 warns about a
 * <script> it will never run; the client copy is marked as inert data instead, the same way the
 * theme provider's script is (app-providers.tsx). Behaviour is unchanged.
 */
export function NoFlashScript({ html, nonce }: { html: string; nonce?: string }) {
  return (
    <script
      nonce={nonce}
      suppressHydrationWarning
      type={typeof window === "undefined" ? undefined : "application/json"}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
