"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { signInWithGoogle } from "@/platform/auth/client";

/** Google "G" on a white disc so it reads on the brand button. */
function GoogleMark() {
  return (
    <span aria-hidden className="grid size-7 place-items-center rounded-full bg-sheet">
      <svg viewBox="0 0 24 24" className="size-4">
        <path fill="#4285F4" d="M22.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.9a5 5 0 0 1-2.2 3.3v2.7h3.6c2.1-1.9 3.3-4.8 3.3-7.8z" />
        <path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.7c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.6H2.1v2.8A11 11 0 0 0 12 23z" />
        <path fill="#FBBC05" d="M5.8 14.1a6.6 6.6 0 0 1 0-4.2V7.1H2.1a11 11 0 0 0 0 9.8l3.7-2.8z" />
        <path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7.1l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4z" />
      </svg>
    </span>
  );
}

/** The primary action on the sign-in screen. */
export function GoogleButton({ configured, next }: { configured: boolean; next?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="node"
      size="lg"
      className="h-12 w-full text-body"
      aria-disabled={!configured || busy || undefined}
      onClick={async () => {
        if (!configured || busy) return;
        setBusy(true);
        try {
          await signInWithGoogle(next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard");
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? <Spinner /> : <GoogleMark />}
      Continue with Google
    </Button>
  );
}
