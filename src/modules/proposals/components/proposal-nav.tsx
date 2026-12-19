"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export interface ProposalNavItem {
  label: string;
  segment: string;
  /** Small count or marker shown after the label. */
  badge?: string | null;
}

/** Sections of one proposal (six at most): line tabs with an orange tick under the current one, scrollable on phones. */
export function ProposalNav({ base, items }: { base: string; items: ProposalNavItem[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Proposal sections" className="-mx-4 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] md:mx-0 md:px-0">
      <ul className="flex min-w-max gap-0.5">
        {items.map((it) => {
          const href = it.segment ? `${base}/${it.segment}` : base;
          const active = it.segment ? pathname === href || pathname.startsWith(`${href}/`) : pathname === base;
          return (
            <li key={it.segment || "overview"}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative -mb-px flex h-11 items-center gap-1.5 rounded-t-[10px] px-3 text-ui whitespace-nowrap text-ink-2 transition-colors duration-(--dur-hover) ease-out after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-action after:opacity-0 fine:hover:bg-raised fine:hover:text-ink",
                  active && "font-semibold text-ink after:opacity-100",
                )}
              >
                {it.label}
                {it.badge && <span className="tabular inline-grid h-5 min-w-5 place-items-center rounded-full bg-raised px-1.5 text-[0.75rem] font-bold text-ink">{it.badge}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
