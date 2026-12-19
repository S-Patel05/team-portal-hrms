"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ErrorState } from "@/components/shell/error-state";
import { PageHeader } from "@/components/shell/page-header";

/** Error surface (DIRECTION.md §8): the masthead stays; the slab names the problem and what still works. */
export default function TimesheetsError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <>
      <PageHeader title="Timesheet" standfirst="The sheet didn’t add up this time; your recorded sessions are untouched." folio="My work" clocks />
      <ErrorState
        title="Couldn’t build this timesheet."
        description="Your clock, status and the attendance page still work, and the export still reads straight from the record."
        onRetry={reset}
        digest={error.digest}
        alternative={
          <Link href="/attendance" className="text-ui text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline">
            Open attendance
          </Link>
        }
      />
    </>
  );
}
