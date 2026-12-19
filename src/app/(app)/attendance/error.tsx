"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ErrorState } from "@/components/shell/error-state";
import { PageHeader } from "@/components/shell/page-header";

/** Error surface (DIRECTION.md §8): the masthead stays; the slab names the problem and what still works. */
export default function AttendanceError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <>
      <PageHeader title="Attendance" standfirst="Your sessions didn’t load this time; nothing you recorded is lost." folio="My work" clocks />
      <ErrorState
        title="Couldn’t load your attendance."
        description="You can still clock in and out from the top bar or the command bar (⌘K); every session is recorded as usual."
        onRetry={reset}
        digest={error.digest}
        alternative={
          <Link href="/timesheets" className="text-ui text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline">
            Open your timesheet
          </Link>
        }
      />
    </>
  );
}
