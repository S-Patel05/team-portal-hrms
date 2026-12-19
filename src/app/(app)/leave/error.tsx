"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ErrorState } from "@/components/shell/error-state";
import { PageHeader } from "@/components/shell/page-header";

export default function LeaveError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <>
      <PageHeader title="Leave" standfirst="Leave didn’t answer in time. Your balances and requests are safe; nothing was changed." />
      <ErrorState
        title="Couldn’t load your leave"
        description="Try again, or open today’s dashboard, where your balances still show. If it keeps failing, send the reference to an admin."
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
