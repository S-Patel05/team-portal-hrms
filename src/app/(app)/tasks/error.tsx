"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ErrorState } from "@/components/shell/error-state";
import { PageHeader } from "@/components/shell/page-header";

export default function TasksError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <>
      <PageHeader title="Action items" standfirst="The list didn’t answer in time. Nothing you did was lost." />
      <ErrorState
        title="Couldn’t load your action items"
        description="Your items are safe; nothing was changed. Try again, or open today’s dashboard, where the ones due today still show."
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
