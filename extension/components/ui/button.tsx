import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "./cn";
import { Spinner } from "./spinner";

export type ButtonVariant = "primary" | "outline" | "ghost" | "link" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground shadow-node hover:bg-signal-hover",
  outline: "border border-border-strong bg-card text-foreground shadow-node hover:bg-muted",
  ghost: "text-foreground hover:bg-muted",
  link: "h-auto px-0 text-signal-text underline-offset-[0.2em] hover:underline",
  danger: "bg-destructive text-destructive-foreground shadow-node hover:opacity-90",
};

const SIZE: Record<ButtonSize, string> = {
  sm: "h-8 gap-1.5 rounded-sm px-3 text-ui",
  md: "h-9 gap-2 rounded-sm px-3.5 text-ui",
  lg: "h-11 gap-2 rounded-sm px-4 text-[0.9375rem] font-semibold",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner and blocks clicks while an action runs (stays focusable). */
  busy?: boolean;
}

/** One button vocabulary everywhere: the portal's primary, outline (secondary), ghost, link and danger. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "outline", size = "md", busy = false, className, children, onClick, disabled, type = "button", ...rest },
  ref,
) {
  const blocked = busy || disabled;
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={(e) => {
        if (busy) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-medium transition-[background-color,box-shadow,transform,opacity] duration-150 ease-out active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 disabled:shadow-none [&_svg]:size-4 [&_svg]:shrink-0",
        VARIANT[variant],
        variant === "link" ? "gap-1 text-ui" : SIZE[size],
        blocked && "active:scale-100",
        className,
      )}
      {...rest}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
});

/** A square icon button that always carries a spoken name and a tooltip. */
export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { label: string }>(function IconButton(
  { label, className, children, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-9 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-[18px]",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});
