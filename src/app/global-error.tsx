"use client";
import { APP_NAME } from "@/config/brand";

/**
 * Last-resort boundary (renders its own <html>). Keep dependency-free: the fonts and the token
 * sheet may not have loaded, so the v2 light canvas, card and primary button are written inline.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif", background: "#F7F7F8", color: "#111827" }}>
        <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 24 }}>
          <div style={{ maxWidth: 480, width: "100%", background: "#FFFFFF", border: "1px solid #E5E7EB", borderRadius: 12, boxShadow: "0 1px 2px rgb(16 24 40 / 0.05), 0 8px 24px -8px rgb(16 24 40 / 0.1)", padding: 32, textAlign: "center" }}>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: "#444C5A" }}>{APP_NAME}</p>
            <h1 style={{ fontSize: 24, lineHeight: 1.25, letterSpacing: "-0.015em", margin: "12px 0 0", fontWeight: 600 }}>The portal couldn’t load.</h1>
            <p style={{ fontSize: 15, lineHeight: 1.5, margin: "8px 0 0", color: "#444C5A" }}>
              Try again. If it keeps happening, tell an admin{error.digest ? ` and share the reference ${error.digest}` : ""}.
            </p>
            <button
              onClick={reset}
              style={{
                marginTop: 24,
                height: 40,
                padding: "0 18px",
                borderRadius: 8,
                border: 0,
                background: "#C2410C",
                color: "#FFFFFF",
                font: "inherit",
                fontSize: 14,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Try again
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
