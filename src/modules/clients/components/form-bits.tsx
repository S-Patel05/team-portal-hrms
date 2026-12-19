"use client";

import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/http/result";

/**
 * Labelled form control (DIRECTION.md §5.10): label above in UI type, help in Cell Muted,
 * "optional" as a word, the error under the field as Bad text with a slash glyph and
 * `role="alert"`; the user's input is preserved. Shared by the ENGINE UI.
 */
export function FormField({
  label,
  htmlFor,
  error,
  hint,
  optional,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  error?: string | null;
  hint?: ReactNode;
  optional?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label htmlFor={htmlFor} className="text-ui text-ink">
        {label}
        {optional && <span className="font-normal text-ink-muted"> · optional</span>}
      </Label>
      {children}
      {hint && !error && (
        <p id={`${htmlFor}-hint`} className="text-cell text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${htmlFor}-error`} role="alert" className="flex items-center gap-1.5 text-cell text-bad">
          <span className="glyph" data-shape="slash" aria-hidden />
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Run a server action with pending state, field errors, and toasts. Returns the data on
 * success or null on failure (errors are already surfaced).
 */
export function useActionRunner() {
  const [pending, startTransition] = useTransition();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  function run<I, O>(action: (input: I) => Promise<ActionResult<O>>, input: I, opts: { success?: string; onSuccess?: (data: O) => void } = {}) {
    setFieldErrors({});
    setFormError(null);
    return new Promise<O | null>((resolve) => {
      startTransition(async () => {
        try {
          const res = await action(input);
          if (res.ok) {
            if (opts.success) toast.success(opts.success);
            opts.onSuccess?.(res.data);
            resolve(res.data);
            return;
          }
          const fe: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.error.fieldErrors ?? {})) if (v?.[0]) fe[k] = v[0];
          setFieldErrors(fe);
          setFormError(res.error.message);
          toast.error(res.error.message);
          resolve(null);
        } catch {
          setFormError("Something went wrong. Please try again.");
          toast.error("Something went wrong. Please try again.");
          resolve(null);
        }
      });
    });
  }

  return { run, pending, fieldErrors, formError, setFormError };
}

/** Form-level error (DIRECTION.md §8): the one permitted tint, Bad at 8%, with the slash glyph. */
export function FormAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="flex min-h-10 items-center gap-2.5 rounded-sm bg-bad/8 px-3 text-cell text-bad">
      <span className="glyph" data-shape="slash" aria-hidden />
      {message}
    </p>
  );
}

/** Native select drawn like `Input` (§5.10): 36px, Slab 2 fill, Control-line border, Ink border on focus. */
export const selectClass =
  "h-9 w-full rounded-sm border border-control-line bg-slab-2 px-3 text-body text-ink outline-none transition-[border-color,background-color] duration-(--dur-ui) ease-out coarse:h-11 focus-visible:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-45 aria-invalid:border-bad";
