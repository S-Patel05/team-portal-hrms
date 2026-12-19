"use client";

import { useCallback, useId, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/http/result";

/**
 * Small form vocabulary shared by every PEOPLE screen: a labelled field with description
 * and error, and a hook that runs a server action, maps field errors, toasts, and refreshes.
 */
export function FormField({
  label,
  htmlFor,
  description,
  error,
  required,
  children,
  className,
}: {
  label: ReactNode;
  htmlFor?: string;
  description?: ReactNode;
  error?: string | string[] | null;
  required?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const msg = Array.isArray(error) ? error[0] : error;
  return (
    <div className={cn("grid gap-1.5", className)} data-invalid={msg ? "true" : undefined}>
      <Label htmlFor={htmlFor} className="text-ui text-ink">
        {label}
        {required && <span className="font-normal text-ink-muted"> · required</span>}
      </Label>
      {children}
      {description && !msg && <p className="text-cell text-ink-muted">{description}</p>}
      {msg && (
        <p role="alert" className="flex items-center gap-1.5 text-cell text-bad">
          <span className="glyph" data-shape="slash" aria-hidden />
          {msg}
        </p>
      )}
    </div>
  );
}

export function useFieldId(prefix: string) {
  const id = useId();
  return (name: string) => `${prefix}-${name}-${id}`;
}

export interface RunOptions<T> {
  success?: string | ((data: T) => string | null) | null;
  refresh?: boolean;
  onSuccess?: (data: T) => void;
}

/** Run a `defineAction` server action with pending state, field errors and toasts. */
export function useAction() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const run = useCallback(
    <T,>(fn: () => Promise<ActionResult<T>>, opts: RunOptions<T> = {}) =>
      new Promise<T | null>((resolve) => {
        startTransition(async () => {
          setFormError(null);
          setFieldErrors({});
          try {
            const res = await fn();
            if (!res.ok) {
              setFieldErrors(res.error.fieldErrors ?? {});
              setFormError(res.error.message);
              toast.error(res.error.message);
              resolve(null);
              return;
            }
            const msg = typeof opts.success === "function" ? opts.success(res.data) : opts.success;
            if (msg) toast.success(msg);
            opts.onSuccess?.(res.data);
            if (opts.refresh !== false) router.refresh();
            resolve(res.data);
          } catch {
            const m = "Something went wrong. Check your connection and try again.";
            setFormError(m);
            toast.error(m);
            resolve(null);
          }
        });
      }),
    [router],
  );

  const errorFor = useCallback((name: string) => fieldErrors[name]?.[0] ?? fieldErrors[`data.${name}`]?.[0] ?? null, [fieldErrors]);
  return { run, pending, fieldErrors, formError, errorFor, setFormError };
}

/** Inline banner for form-level errors (screen-reader announced). */
export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="flex min-h-10 items-center gap-2 rounded-sm bg-[color-mix(in_oklab,var(--bad)_8%,transparent)] px-3 text-body text-bad">
      <span className="glyph" data-shape="slash" aria-hidden />
      {message}
    </p>
  );
}

/** Native select styled like the shadcn input (keyboard and mobile friendly, no portal). */
export function NativeSelect({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      {...props}
      className={cn(
        "h-9 w-full min-w-0 rounded-sm border border-control-line bg-slab-2 px-2.5 text-body text-ink outline-none transition-[border-color,background-color] duration-(--dur-ui) ease-out coarse:h-11",
        "focus-visible:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-45 aria-invalid:border-bad",
        className,
      )}
    >
      {children}
    </select>
  );
}

/** Replace `?tab=` in the URL without a navigation (keeps tabs linkable). */
export function syncTabParam(tab: string) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.set("tab", tab);
  window.history.replaceState(window.history.state, "", url.toString());
}
