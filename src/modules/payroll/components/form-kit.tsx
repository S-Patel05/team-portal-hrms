"use client";

import { useCallback, useEffect, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { StateGlyph } from "@/components/shell/glyphs";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/platform/http/result";

/**
 * Small form kit shared by the payroll and finance screens (DIRECTION.md §5.9, §8): one submit
 * hook that maps `ActionResult` field errors onto fields, a field row with the label above in UI
 * type and a Bad message with a slash glyph under it, inline error rows instead of tinted boxes,
 * and a download button that mints its URL on click.
 */
export function useActionSubmit() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const run = useCallback(
    <T,>(fn: () => Promise<ActionResult<T>>, opts: { success?: string; onSuccess?: (data: T) => void; refresh?: boolean } = {}) =>
      new Promise<boolean>((resolve) => {
        startTransition(async () => {
          setErrors({});
          setFormError(null);
          const res = await fn();
          if (!res.ok) {
            setErrors(res.error.fieldErrors ?? {});
            setFormError(res.error.message);
            // Errors belong inline (FormAlert / FormRow); a toast would only repeat them.
            resolve(false);
            return;
          }
          if (opts.success) toast.success(opts.success);
          opts.onSuccess?.(res.data);
          if (opts.refresh !== false) router.refresh();
          resolve(true);
        });
      }),
    [router],
  );

  return { run, pending, errors, formError, setErrors };
}

/** Matches a media query on the client; false during SSR. Used to open detail as a bottom sheet on phones. */
export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatches(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return matches;
}

/** Drawer side per pointer class: a 480px side panel on desktop, an 82dvh bottom sheet on phones (§5.11). */
export function useDrawerSide(): "right" | "bottom" {
  return useMediaQuery("(min-width: 768px)") ? "right" : "bottom";
}

export function FormRow({
  label,
  htmlFor,
  error,
  hint,
  children,
  className,
  optional,
  required,
}: {
  label: ReactNode;
  htmlFor?: string;
  error?: string[] | string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
  optional?: boolean;
  /** Says "required" as a word beside the label (never an asterisk). */
  required?: boolean;
}) {
  const msg = Array.isArray(error) ? error[0] : error;
  const hintId = htmlFor ? `${htmlFor}-hint` : undefined;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <Label htmlFor={htmlFor} className="flex items-baseline gap-1.5 text-ui text-ink">
        {label}
        {optional && <span className="text-cell font-normal text-ink-muted">optional</span>}
        {required && <span className="text-cell font-normal text-ink-muted">required</span>}
      </Label>
      {children}
      {msg ? (
        <p role="alert" className="flex items-center gap-1.5 text-cell text-bad">
          <StateGlyph shape="slash" color="bad" size={8} />
          {msg}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-cell text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** A label · input pair on a hairline, for amount sheets (earnings, deductions). 40px row, figure input right. */
export function AmountRow({ id, label, value, onChange, error, readOnly, hint, placeholder = "0.00" }: {
  id: string;
  label: ReactNode;
  value: string;
  onChange?: (v: string) => void;
  error?: string[] | string;
  readOnly?: boolean;
  hint?: ReactNode;
  placeholder?: string;
}) {
  const msg = Array.isArray(error) ? error[0] : error;
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_8.5rem] items-center gap-x-3 gap-y-1 py-1.5">
      <label htmlFor={id} className="min-w-0 truncate text-body text-ink">
        {label}
      </label>
      <Input
        id={id}
        inputMode="decimal"
        className={cn("tabular text-right", readOnly && "text-ink-muted")}
        placeholder={placeholder}
        value={value}
        readOnly={readOnly}
        aria-invalid={msg ? true : undefined}
        aria-describedby={hintId}
        onChange={(e) => onChange?.(e.target.value)}
      />
      {msg ? (
        <p role="alert" className="col-span-2 flex items-center gap-1.5 text-cell text-bad">
          <StateGlyph shape="slash" color="bad" size={8} />
          {msg}
        </p>
      ) : hint ? (
        <p id={hintId} className="col-span-2 text-cell text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function SubmitButton({ pending, children, className, variant = "node", size = "default", type = "submit", onClick, disabled, chord }: {
  pending: boolean;
  children: ReactNode;
  className?: string;
  /** `node` is the screen's one orange object; everything else is outline or quiet. */
  variant?: "node" | "default" | "outline" | "secondary" | "ghost" | "quiet" | "destructive";
  size?: "default" | "sm" | "lg";
  type?: "submit" | "button";
  onClick?: () => void;
  disabled?: boolean;
  /** A keycap hint shown on fine pointers ("⌘↵"). */
  chord?: string;
}) {
  return (
    <Button type={type} variant={variant} size={size} className={className} aria-disabled={pending || disabled || undefined} disabled={pending || disabled} onClick={onClick}>
      {pending && <Spinner data-icon="inline-start" />}
      {children}
      {chord && (
        <kbd aria-hidden className="kw-kbd ml-1 hidden fine:inline-flex">
          {chord}
        </kbd>
      )}
    </Button>
  );
}

/** Submit error as an inline error row: slash glyph + Bad title, never a tinted box (§8). */
export function FormAlert({ message, detail }: { message: string | null; detail?: ReactNode }) {
  if (!message) return null;
  return (
    <p role="alert" className="flex min-h-10 items-center gap-2 text-cell">
      <StateGlyph shape="slash" color="bad" size={8} />
      <span className="text-bad">{message}</span>
      {detail && <span className="text-ink-muted"> · {detail}</span>}
    </p>
  );
}

/** A 1px "saving" hairline along the bottom of a row while an optimistic change is in flight (§8). */
export function SavingLine({ active }: { active: boolean }) {
  return active ? <span aria-hidden className="kw-saving" /> : null;
}

/** Mints a short-lived download URL on click (never during render) and navigates to it. */
export function DownloadButton({
  getUrl,
  label = "Download",
  variant = "outline",
  size = "sm",
  icon = "download",
  className,
  ariaLabel,
}: {
  getUrl: () => Promise<ActionResult<string>>;
  label?: string;
  variant?: "default" | "outline" | "secondary" | "ghost" | "quiet";
  size?: "default" | "sm" | "xs";
  icon?: "download" | "file" | "none";
  className?: string;
  ariaLabel?: string;
}) {
  const [busy, setBusy] = useState(false);
  const Icon = icon === "file" ? FileText : Download;
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      aria-label={ariaLabel}
      aria-disabled={busy || undefined}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const res = await getUrl();
          if (!res.ok) toast.error(res.error.message);
          else window.location.assign(res.data);
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? <Spinner data-icon="inline-start" /> : icon !== "none" ? <Icon data-icon="inline-start" /> : null}
      {label}
    </Button>
  );
}

/** Submits the nearest form on ⌘↵ / Ctrl↵ (the chord printed on the node). */
export function useSubmitChord(ref: React.RefObject<HTMLFormElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        el.requestSubmit();
      }
    };
    el.addEventListener("keydown", on);
    return () => el.removeEventListener("keydown", on);
  }, [ref]);
}
