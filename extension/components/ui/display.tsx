import type { HTMLAttributes, ReactNode } from "react";
import { CircleAlert, RefreshCw, type LucideIcon } from "lucide-react";
import { Button } from "./button";
import { cn } from "./cn";

export type Tone = "success" | "warning" | "danger" | "info" | "neutral" | "brand" | "ai";

const PILL: Record<Tone, string> = {
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-destructive-soft text-destructive",
  info: "bg-info-soft text-info",
  neutral: "bg-neutral-soft text-neutral-text",
  brand: "bg-signal-soft text-signal-text",
  ai: "bg-ai-soft text-ai",
};

const DOT: Record<Tone, string> = {
  success: "bg-ok-dot",
  warning: "bg-warn-dot",
  danger: "bg-bad-dot",
  info: "bg-info-dot",
  neutral: "bg-ink-subtle",
  brand: "bg-primary",
  ai: "bg-ai",
};

/** A status is never colour alone: tinted pill, dot (or icon) and a word (DESIGN.md §1.3). */
export function Pill({ tone, children, icon: Icon, className, dot = true }: { tone: Tone; children: ReactNode; icon?: LucideIcon; className?: string; dot?: boolean }) {
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2 text-2xs font-medium whitespace-nowrap", PILL[tone], className)}>
      {Icon ? <Icon aria-hidden className="size-3.5" /> : dot ? <span aria-hidden className={cn("size-2 rounded-full", DOT[tone])} /> : null}
      {children}
    </span>
  );
}

export function Dot({ tone, className, live = false }: { tone: Tone; className?: string; live?: boolean }) {
  return <span aria-hidden className={cn("inline-block size-2.5 shrink-0 rounded-full", DOT[tone], live && "kw-live text-ok-dot", className)} />;
}

const AVATAR = ["bg-info-soft text-info", "bg-success-soft text-success", "bg-ai-soft text-ai", "bg-signal-soft text-signal-text"];

/** Initials on a stable tint per person (portal Avatar). */
export function Avatar({ name, initials, className }: { name: string; initials: string; className?: string }) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (
    <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-full text-ui font-semibold", AVATAR[h % AVATAR.length], className)}>
      {initials.slice(0, 2).toUpperCase()}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("kw-skeleton rounded-sm", className)} />;
}

/** A grouped list surface: white, 1px border, 12px radius (never a card inside a card). */
export function Group({ children, className, as: As = "div", ...rest }: HTMLAttributes<HTMLElement> & { as?: "div" | "section" | "ul" | "ol" }) {
  return (
    <As className={cn("overflow-hidden rounded-lg border border-border bg-card shadow-slab", className)} {...rest}>
      {children}
    </As>
  );
}

/** Section heading row: 16px semibold title, optional count and actions on the right. */
export function SectionHead({ title, count, children, id, className }: { title: ReactNode; count?: number | null; children?: ReactNode; id?: string; className?: string }) {
  return (
    <div className={cn("flex min-h-9 items-center justify-between gap-3", className)}>
      <h2 id={id} className="flex items-center gap-2 text-sub text-foreground">
        {title}
        {typeof count === "number" && count > 0 && (
          <span className="rounded-full bg-muted px-2 py-px text-2xs font-semibold text-muted-foreground tabular">{count}</span>
        )}
      </h2>
      {children && <div className="flex items-center gap-1">{children}</div>}
    </div>
  );
}

/** Empty: an icon in a soft circle, what will appear here, and (optionally) the one action. */
export function Empty({ icon: Icon, title, body, children, className }: { icon: LucideIcon; title: string; body?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center px-6 py-8 text-center", className)}>
      <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
        <Icon aria-hidden className="size-5" />
      </span>
      <p className="mt-3 text-ui font-semibold text-foreground">{title}</p>
      {body && <p className="mt-1 max-w-[30ch] text-cell text-muted-foreground">{body}</p>}
      {children && <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

/** An error in place of content: what happened, and Try again. */
export function ErrorLine({ message, onRetry, className }: { message: string; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" className={cn("flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive-soft px-3.5 py-3", className)}>
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1">
        <p className="text-cell font-medium text-foreground">{message}</p>
        {onRetry && (
          <Button variant="link" className="mt-1" onClick={onRetry}>
            <RefreshCw aria-hidden />
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}
