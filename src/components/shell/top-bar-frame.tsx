"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/**
 * The top bar's frame (DIRECTION-V3 §6): transparent over the canvas until the page scrolls, then a
 * hairline appears under it. No backdrop blur (phones on slow networks, §13).
 */
export function TopBarFrame({ children, className }: { children: ReactNode; className?: string }) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <header
      data-scrolled={scrolled || undefined}
      className={cn(
        "sticky top-0 z-30 border-b border-transparent bg-[color-mix(in_oklab,var(--canvas)_94%,transparent)] transition-[border-color,background-color] duration-(--dur-hover) data-scrolled:border-line data-scrolled:bg-canvas",
        className,
      )}
    >
      {children}
    </header>
  );
}

/**
 * Phone app bar title (DIRECTION-V3 §6, R2 "say it once"): the page's own heading is the title; the
 * app bar shows it only after you scroll past that heading.
 */
export function ScrolledTitle() {
  const pathname = usePathname();
  // State is tagged with the page it belongs to, so a new page never shows the old title.
  const [seen, setSeen] = useState<{ path: string; title: string | null; past: boolean }>({ path: "", title: null, past: false });
  useEffect(() => {
    let observer: IntersectionObserver | null = null;
    // The page renders after the shell: look for its heading on the next frame.
    const raf = requestAnimationFrame(() => {
      const h1 = document.querySelector<HTMLElement>("#main h1");
      const title = h1?.textContent?.trim() || null;
      setSeen({ path: pathname, title, past: false });
      if (!h1 || typeof IntersectionObserver === "undefined") return;
      observer = new IntersectionObserver(([e]) => setSeen({ path: pathname, title, past: !e!.isIntersecting && e!.boundingClientRect.top < 0 }), { rootMargin: "-56px 0px 0px 0px" });
      observer.observe(h1);
    });
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
    };
  }, [pathname]);
  const title = seen.path === pathname ? seen.title : null;
  const visible = seen.path === pathname && seen.past;
  return (
    <span
      aria-hidden
      className={cn(
        "min-w-0 flex-1 truncate text-body font-semibold text-ink transition-[opacity,transform] duration-(--dur-pop) ease-out",
        visible && title ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0",
      )}
    >
      {title}
    </span>
  );
}
