"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { usePathname } from "next/navigation";
import { matchNav, NAV_SECTIONS } from "@/config/nav";

/** Breadcrumb in the top bar: Section / Page, Cell Muted → Ink (DIRECTION.md §6.2). */
export function Crumbs() {
  const pathname = usePathname();
  const item = matchNav(pathname);
  if (!item) return null;
  const section = NAV_SECTIONS.find((s) => s.id === item.section);
  const deeper = pathname !== item.href;
  return (
    <nav aria-label="Where you are" className="flex items-center gap-1.5 text-ui font-medium text-ink-muted">
      {section && (
        <>
          <span>{section.title}</span>
          <ChevronRight aria-hidden className="size-3.5 text-ink-subtle" />
        </>
      )}
      {deeper ? (
        <Link href={item.href} className="rounded-xs fine:hover:text-ink fine:hover:underline">
          {item.title}
        </Link>
      ) : (
        <span className="font-semibold text-ink" aria-current="page">
          {item.title}
        </span>
      )}
    </nav>
  );
}
