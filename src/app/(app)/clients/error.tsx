"use client";

import { useEffect } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { ErrorState } from "@/components/shell/error-state";

export default function ClientsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <>
      <PageHeader title="Clients and projects" standfirst="The list didn’t load. Projects you open from elsewhere, and everything else in the portal, still work." settle={false} />
      <ErrorState
        title="Couldn’t load clients and projects."
        description="Nothing was changed. Try again, or search for a project from the command bar."
        digest={error.digest}
        onRetry={reset}
        alternative={
          <Link href="/dashboard" className="text-cell text-ink underline underline-offset-[0.2em] decoration-line-strong">
            Go to today
          </Link>
        }
      />
    </>
  );
}
