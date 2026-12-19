"use client";

import { useCallback, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { PaletteAction } from "@/platform/palette";

/**
 * Runs a command bar action the same way from the command bar and from a keyboard shortcut:
 * a page action navigates; a server action runs, then shows its toast and refreshes the page.
 */
export function usePaletteRunner() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const run = useCallback(
    (a: PaletteAction) => {
      if (a.href) {
        router.push(a.href);
        return;
      }
      if (!a.run) return;
      startTransition(async () => {
        const result = await a.run!();
        if (result && !result.ok) toast.error(result.error?.message ?? "That didn’t work. Try again.");
        else {
          toast.success(a.successMessage ?? `${a.label} · done`);
          router.refresh();
        }
      });
    },
    [router],
  );
  return { run, pending };
}
