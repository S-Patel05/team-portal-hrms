import Link from "next/link";
import { Inbox, ListChecks, NotebookPen, TreePalm, Wallet, type LucideIcon } from "lucide-react";
import type { Actor } from "@/platform/authz/actor";
import { can } from "@/platform/authz/policy";
import { AREA_GLYPH, type AreaHue } from "@/components/shell/area";
import { AreaTile } from "@/components/shell/area-tile";
import { cn } from "@/lib/utils";

type Quick = { key: string; label: string; href: string; icon: LucideIcon; hue: AreaHue };

/** The daily jobs one tap from Home, role-gated (DIRECTION-V3 §9 Quick-action grid). */
export function quickActionsFor(actor: Actor, opts: { decider: boolean }): Quick[] {
  const out: Quick[] = [];
  if (can(actor, "leave.self")) out.push({ key: "leave", label: "Request leave", href: "/leave?new=1", icon: TreePalm, hue: "teal" });
  if (can(actor, "eod.self")) out.push({ key: "report", label: "Write report", href: "/eod", icon: NotebookPen, hue: "indigo" });
  if (can(actor, "salary.self")) out.push({ key: "salary", label: "Salary slip", href: "/my/salary", icon: Wallet, hue: "lime" });
  if (opts.decider) out.push({ key: "requests", label: "Approvals", href: "/approvals", icon: Inbox, hue: "blue" });
  else if (can(actor, "tasks.self")) out.push({ key: "task", label: "My tasks", href: "/tasks", icon: ListChecks, hue: "green" });
  return out.slice(0, 4);
}

/**
 * Phone Home: a 2 × 2 grid of the daily jobs under the hero (DIRECTION-V3 §9). Replaces sideways
 * chips, which clipped at 360px. Each tile is a 64px target with an area tile and a plain label.
 */
export function QuickActionGrid({ items, className }: { items: Quick[]; className?: string }) {
  if (items.length === 0) return null;
  return (
    <nav aria-label="Quick actions" className={cn("grid grid-cols-2 gap-2.5", className)}>
      {items.map((q) => (
        <Link
          key={q.key}
          href={q.href}
          className="kw-control kw-press flex min-h-16 items-center gap-3 rounded-[var(--r-tile)] border border-line bg-surface px-3 py-2.5 text-ui leading-tight font-semibold text-ink shadow-1"
        >
          <AreaTile icon={q.icon} hue={q.hue} size="md" />
          <span className="min-w-0">{q.label}</span>
        </Link>
      ))}
    </nav>
  );
}

/** Desktop header actions: the same jobs as quiet outline buttons (never a second filled button). */
export function HeaderQuickActions({ items }: { items: Quick[] }) {
  const shown = items.filter((q) => q.key !== "salary").slice(0, 2);
  if (shown.length === 0) return null;
  return (
    <div className="hidden shrink-0 items-center gap-2 lg:flex">
      {shown.map((q) => {
        const Icon = q.icon;
        return (
          <Link
            key={q.key}
            href={q.href}
            className="kw-control kw-press inline-flex h-10 items-center gap-2 rounded-[var(--r-control)] border border-line-strong bg-surface px-3.5 text-ui font-semibold text-ink shadow-1 fine:hover:bg-raised"
          >
            <Icon className={cn("size-[1.125rem]", AREA_GLYPH[q.hue])} aria-hidden />
            {q.label}
          </Link>
        );
      })}
    </div>
  );
}
