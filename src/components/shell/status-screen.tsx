import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { AppLogo } from "./brand";

type Tone = "neutral" | "warning" | "danger" | "info";

const TONE: Record<Tone, string> = {
  neutral: "bg-slab-2 text-ink-muted",
  warning: "bg-warn-soft text-warn",
  danger: "bg-bad-soft text-bad",
  info: "bg-info-soft text-info-ink",
};

/**
 * Full-screen status page (403, 404, denied, crash) outside or inside the app frame
 * (DIRECTION-V2 §2.12): the logo, one card with an icon in a tinted circle, a heading that says
 * what happened in plain words, one sentence on what to do next, and the actions.
 * `framed` (default) draws the page canvas and logo; pass false inside the app shell.
 */
export function StatusScreen({
  icon: Icon,
  tone = "neutral",
  title,
  children,
  actions,
  footnote,
  framed = true,
  className,
}: {
  icon: LucideIcon;
  tone?: Tone;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  footnote?: ReactNode;
  framed?: boolean;
  className?: string;
}) {
  const card = (
    <div className={cn("kw-settle slab w-full max-w-[30rem] p-6 text-center md:p-8", className)} style={{ "--i": 0 } as React.CSSProperties}>
      <span className={cn("mx-auto grid size-12 place-items-center rounded-full", TONE[tone])}>
        <Icon className="size-6" aria-hidden />
      </span>
      <h1 className="kw-display mt-4 text-ink">{title}</h1>
      {children && <div className="mt-2 text-body text-ink-muted">{children}</div>}
      {actions && <div className="mt-6 flex flex-wrap items-center justify-center gap-2">{actions}</div>}
      {footnote && <p className="mt-5 text-2xs text-ink-subtle">{footnote}</p>}
    </div>
  );
  if (!framed) return <div className="grid min-h-[60vh] place-items-center py-10">{card}</div>;
  return (
    <div className="flex min-h-dvh flex-col bg-ground text-ink">
      <header className="flex h-16 items-center px-6 md:px-10">
        <AppLogo className="h-[1.375rem]" />
      </header>
      <main className="grid flex-1 place-items-center px-4 pb-16">{card}</main>
    </div>
  );
}
