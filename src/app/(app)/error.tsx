"use client";

import { useEffect } from "react";
import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusScreen } from "@/components/shell/status-screen";

/**
 * Page error (DIRECTION-V2 §2.8): names the problem, says what still works, offers Try again
 * (primary) and Go to Home. The sidebar and top bar stay.
 */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <StatusScreen
      framed={false}
      icon={TriangleAlert}
      tone="danger"
      title="Something broke on this page."
      footnote={error.digest ? `Reference ${error.digest}, if you tell an admin.` : undefined}
      actions={
        <>
          <Button variant="outline" asChild>
            <Link href="/dashboard">Go to Home</Link>
          </Button>
          <Button variant="node" onClick={reset}>
            Try again
          </Button>
        </>
      }
    >
      The rest of the portal still works: your clock, status and the other pages are unaffected. Your data is safe.
    </StatusScreen>
  );
}
