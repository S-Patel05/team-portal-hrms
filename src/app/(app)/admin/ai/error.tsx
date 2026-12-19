"use client";

import { useEffect } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { ErrorState } from "@/components/shell/error-state";

export default function AiAdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <>
      <PageHeader title="AI and vault" standfirst="This page didn’t load. Keys in the vault, budgets and running engine work are unaffected." settle={false} />
      <ErrorState
        title="Couldn’t load the AI settings."
        description="Nothing was changed. Try again; if it keeps failing, the usage query is the usual suspect."
        digest={error.digest}
        onRetry={reset}
        alternative={
          <Link href="/admin/audit" className="text-cell text-ink underline underline-offset-[0.2em] decoration-line-strong">
            Open the audit log
          </Link>
        }
      />
    </>
  );
}
