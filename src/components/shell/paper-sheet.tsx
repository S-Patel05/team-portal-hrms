import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Paper sheet (DIRECTION.md §5.6): the level-3 reading surface for anything that is literally
 * a document (payslip, spec, proposal, Blueprint, EOD report, share page), in both themes.
 * Kicker line ruled under: left "The company · for {client}", right "{version} · {date}".
 * Nothing is boxed inside the sheet: blocks are separated by a 1px rule and 24px.
 *
 *   <PaperSheet kicker={{ left: "Payslip · October 2026", right: "Paid Thu 5 Nov" }} size="a4">…</PaperSheet>
 */
export function PaperSheet({
  kicker,
  children,
  className,
  size,
  index,
  as: Tag = "article",
  ...rest
}: {
  kicker?: { left?: ReactNode; right?: ReactNode };
  children: ReactNode;
  className?: string;
  /** Page proportions visible on screen: US Letter for client documents, A4 for payslips/HR. */
  size?: "letter" | "a4";
  /** Position in the page's settle (sheets take 560ms). */
  index?: number;
  as?: "article" | "div" | "section";
  [key: string]: unknown;
}) {
  return (
    <Tag
      data-slot="sheet"
      className={cn(
        "sheet px-5 py-6 md:px-11 md:py-12",
        size === "letter" && "aspect-[8.5/11] md:min-h-[calc(760px*11/8.5)]",
        size === "a4" && "aspect-[210/297] md:min-h-[calc(760px*297/210)]",
        index !== undefined && "kw-settle kw-settle--sheet",
        className,
      )}
      style={index !== undefined ? ({ "--i": index } as CSSProperties) : undefined}
      {...rest}
    >
      {kicker && (
        <div className="sheet__kicker mb-7">
          <span className="min-w-0 truncate">{kicker.left}</span>
          <span className="tabular shrink-0">{kicker.right}</span>
        </div>
      )}
      {children}
    </Tag>
  );
}

/** A ruled block inside a sheet: 24px above the rule, Head 26 if titled, Read text. */
export function SheetBlock({ number, title, children, className }: { number?: ReactNode; title?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("border-t border-sheet-line pt-6 [&+&]:mt-6 first:border-0 first:pt-0", className)}>
      <div className={cn(number !== undefined && "grid grid-cols-[2.75rem_minmax(0,1fr)]")}>
        {number !== undefined && <span className="tabular pt-1 text-cell text-sheet-muted">{number}</span>}
        <div className="min-w-0">
          {title && <h2 className="kw-head mb-2.5 text-[1.625rem] text-sheet-ink">{title}</h2>}
          <div className="kw-read text-sheet-ink [&_p+p]:mt-4">{children}</div>
        </div>
      </div>
    </section>
  );
}
