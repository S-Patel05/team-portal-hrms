import Link from "next/link";
import { cn } from "@/lib/utils";
import type { DashboardViewDef, DashboardViewId } from "../views";

/** Dashboard view switcher: links (not client tabs) so each view is a shareable URL. A segmented control: the active view is a white thumb. */
export function ViewTabs({ views, current, home }: { views: DashboardViewDef[]; current: DashboardViewId; home: DashboardViewId }) {
  if (views.length < 2) return null;
  return (
    <nav aria-label="Dashboard views" className="-mx-1 overflow-x-auto px-1">
      <ul className="inline-flex min-w-max gap-1 rounded-[10px] bg-slab-2 p-1 ring-1 ring-inset ring-line">
        {views.map((v) => {
          const active = v.id === current;
          return (
            <li key={v.id}>
              <Link
                href={v.id === home ? "/dashboard" : `/dashboard?view=${v.id}`}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "kw-control inline-flex h-8 items-center rounded-[7px] px-3.5 text-ui font-medium transition-colors duration-(--dur-ui) ease-out coarse:h-10",
                  active ? "bg-slab font-semibold text-ink shadow-node ring-1 ring-line" : "text-ink-muted fine:hover:bg-slab/60 fine:hover:text-ink",
                )}
              >
                {v.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
