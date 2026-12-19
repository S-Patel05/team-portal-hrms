"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ErrorState } from "@/components/shell/error-state";
import { PageHeader } from "@/components/shell/page-header";

/** Error surface (DIRECTION.md §8): the masthead stays; the slab names the problem and what still works. */
export default function WorkingNowError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <>
      <PageHeader title="Working now" standfirst="Presence didn’t answer in time, so we can’t show who’s working right now." folio="Team" clocks />
      <ErrorState
        title="Couldn’t load who’s working now."
        description="Your own clock and status are unaffected, and the directory still shows everyone’s local time."
        onRetry={reset}
        digest={error.digest}
        alternative={
          <Link href="/directory" className="text-ui text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline">
            Open the directory
          </Link>
        }
      />
    </>
  );
}
