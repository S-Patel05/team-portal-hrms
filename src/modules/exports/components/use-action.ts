"use client";

import { useCallback, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ActionError, ActionResult } from "@/platform/http/result";

/**
 * (EXPORTS copy of the shared pattern) Run a server action from a client component: pending state, toast on success/failure,
 * field errors for forms, and a router refresh so server-rendered data updates.
 */
export function useAction() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<ActionError | null>(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async <I, O>(
      action: (input: I) => Promise<ActionResult<O>>,
      input: I,
      opts: { success?: string | ((data: O) => string); refresh?: boolean; silentError?: boolean } = {},
    ): Promise<ActionResult<O>> => {
      setError(null);
      setBusy(true);
      let result: ActionResult<O>;
      try {
        result = await action(input);
      } catch {
        result = { ok: false, error: { code: "INTERNAL", message: "Could not reach the server. Check your connection and try again." } };
      } finally {
        setBusy(false);
      }
      if (!result.ok) {
        setError(result.error);
        if (!opts.silentError) toast.error(result.error.message);
        return result;
      }
      if (opts.success) toast.success(typeof opts.success === "function" ? opts.success(result.data) : opts.success);
      if (opts.refresh !== false) startTransition(() => router.refresh());
      return result;
    },
    [router],
  );

  const fieldError = (name: string) => error?.fieldErrors?.[name]?.[0];
  return { run, pending: pending || busy, error, setError, fieldError, router };
}
