import { ShieldCheck, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Sandboxed demo viewer (DEMO-02). The demo is served from the separate demo origin and
 * framed with `sandbox="allow-scripts"` only: no same-origin access, no forms, popups or
 * top navigation, no referrer. Server component (no client JS needed).
 *
 * Drawn as a framed sheet (SURFACE-GUIDE §14): a header bar that names the option and version
 * and says, in words, that the data is made up; an "Out of date" line when the agreed version
 * moved; the demo below on the light sheet in every mode (it is a client artefact).
 */
export function DemoFrame({ src, title, label, notice, className }: { src: string; title: string; label?: string; notice?: string; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-[var(--r-card)] border border-line-strong bg-surface shadow-2", className)}>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line bg-raised px-4 py-2 text-meta text-ink-2">
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5" aria-hidden>
            <span className="size-2.5 rounded-full border border-line-strong bg-surface" />
            <span className="size-2.5 rounded-full border border-line-strong bg-surface" />
            <span className="size-2.5 rounded-full border border-line-strong bg-surface" />
          </span>
          {label && <span className="min-w-0 truncate font-semibold text-ink">{label}</span>}
        </span>
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <ShieldCheck className="size-4 shrink-0 text-ok-ink" aria-hidden />
          <span className="min-w-0">Made-up data. Nothing you do here is sent anywhere.</span>
        </span>
      </div>
      {notice && (
        <p className="flex items-center gap-2 border-b border-line bg-wait-bg px-4 py-2 text-ui text-ink">
          <TriangleAlert className="size-4 shrink-0 text-wait-ink" aria-hidden />
          {notice}
        </p>
      )}
      <iframe src={src} title={title} sandbox="allow-scripts" referrerPolicy="no-referrer" loading="lazy" className="block h-[min(82dvh,900px)] w-full border-0 bg-sheet" />
    </div>
  );
}
