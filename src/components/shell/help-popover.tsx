"use client";

import type { ReactNode } from "react";
import { CircleHelp } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { openHelp } from "./help-events";

/**
 * "What's this?" (DIRECTION-V3 §9, §11.2): a `?` button next to a term opens two sentences of plain
 * definition and "More in Help". The glossary uses the same words. Never the only place an important
 * fact lives.
 */
export function HelpPopover({ term, children, className }: { term: string; children: ReactNode; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          "kw-control inline-grid size-7 shrink-0 place-items-center rounded-full align-middle text-ink-2 transition-colors duration-(--dur-hover) fine:hover:bg-raised fine:hover:text-ink coarse:size-10",
          className,
        )}
        aria-label={`What's this: ${term}`}
      >
        <CircleHelp className="size-[1.125rem]" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(20rem,calc(100vw-2rem))] gap-2">
        <p className="text-ui font-semibold text-ink">{term}</p>
        <div className="text-ui font-normal text-ink-2">{children}</div>
        <button type="button" onClick={() => openHelp("glossary")} className="self-start rounded-[8px] text-ui font-semibold text-action-ink fine:hover:underline">
          More in Help
        </button>
      </PopoverContent>
    </Popover>
  );
}
