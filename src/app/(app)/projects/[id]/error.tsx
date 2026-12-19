"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ErrorState } from "@/components/shell/error-state";

/** A project section that failed (DIRECTION.md §8): the masthead, tabs and rail stay; the slab names the problem. */
export default function ProjectSectionError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <ErrorState
      title="Couldn’t load this part of the project."
      description="The project itself is fine: its other sections, sources and chat are unaffected. Nothing you entered was lost."
      digest={error.digest}
      onRetry={reset}
      alternative={
        <Link href="/clients" className="text-cell text-ink underline underline-offset-[0.2em] decoration-line-strong">
          Back to clients and projects
        </Link>
      }
    />
  );
}
