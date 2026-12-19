"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ErrorState } from "@/components/shell/error-state";
import { PageHeader } from "@/components/shell/page-header";

export default function EodError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <>
      <PageHeader title="End-of-day report" standfirst="The report didn’t answer in time. Anything you saved as a draft is still saved." />
      <ErrorState
        title="Couldn’t load your end of day"
        description="Your drafts and sent reports are safe; nothing was changed. Try again, or write it later from today’s dashboard."
        digest={error.digest}
        onRetry={reset}
        alternative={
          <Link href="/dashboard" className="text-cell text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline">
            Go to today
          </Link>
        }
      />
    </>
  );
}
