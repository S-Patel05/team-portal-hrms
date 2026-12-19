import type { ReactNode } from "react";
import { UserAvatar } from "@/components/shell/user-avatar";
import { cn } from "@/lib/utils";

/**
 * Person header (SURFACE-GUIDE §12): photo, work name as the page title, title and team, where they are
 * and the small facts, with at most one filled action on the right. Used by My profile, a colleague's
 * profile and the People record so a person always looks the same. The h1 is the person's name.
 */
export function ProfileHero({
  name,
  photoUrl,
  line,
  facts,
  presence,
  badges,
  actions,
  breadcrumbs,
  className,
}: {
  name: string;
  photoUrl: string | null;
  /** "HR & Operations Administrator · Operations" */
  line: ReactNode;
  /** Small facts ("New York · 10:12 PM", "Admin · EMP-005"). */
  facts?: ReactNode;
  /** The presence glyph for the avatar. */
  presence?: ReactNode;
  badges?: ReactNode;
  actions?: ReactNode;
  breadcrumbs?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("kw-settle mb-6 flex flex-col gap-5 md:flex-row md:items-end md:justify-between", className)} style={{ "--i": 0 } as React.CSSProperties}>
      <div className="flex min-w-0 items-center gap-4 md:gap-5">
        <UserAvatar name={name} src={photoUrl} size="xl" presence={presence} />
        <div className="min-w-0">
          {breadcrumbs}
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="kw-display text-ink">{name}</h1>
            {badges}
          </div>
          <p className="mt-1 text-body text-ink">{line}</p>
          {facts && <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-2">{facts}</div>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
