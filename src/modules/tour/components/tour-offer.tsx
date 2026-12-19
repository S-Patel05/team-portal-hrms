"use client";

import { Compass, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { TourDef } from "../types";

/**
 * A small card in the corner that offers a tour (first sign-in, or the first visit to a complex
 * page) or offers to resume one that was stopped. It covers nothing important, takes no focus and
 * goes away with "Not now"; every tour stays available in Help and the command bar.
 */
export function TourOffer({
  tour,
  steps,
  welcome,
  resumeAt,
  firstName,
  onStart,
  onLater,
}: {
  tour: TourDef;
  steps: number;
  welcome?: boolean;
  /** Set when offering to resume a stopped tour (0-based step). */
  resumeAt?: number;
  firstName: string;
  onStart: () => void;
  onLater: () => void;
}) {
  const resuming = resumeAt !== undefined;
  const minutes = `${tour.minutes}-minute`;
  const title = resuming
    ? `“${tour.title}” stopped at step ${Math.min(resumeAt + 1, steps)} of ${steps}.`
    : welcome
      ? `Welcome, ${firstName || "and hello"}. Take a ${minutes} tour?`
      : `New to this page? Take a ${minutes} tour.`;
  const body = resuming ? "Pick it up where you left it, or later from Help." : welcome ? "See where everything lives and what to do first. You can stop at any time." : tour.summary;

  return (
    <section
      aria-label={resuming ? "Resume the tour" : "Tour offer"}
      data-tour-offer=""
      className="kw-settle fixed right-3 bottom-[calc(var(--bottombar-h)+0.75rem)] left-3 z-[45] rounded-[var(--r-card)] border border-line bg-overlay p-4 shadow-3 sm:left-auto sm:w-[22rem] lg:right-6 lg:bottom-6"
    >
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-a-blue-tile text-a-blue">
          <Compass className="size-[1.125rem]" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-body font-semibold text-ink">{title}</h2>
          <p className="mt-0.5 text-ui font-normal text-ink-2">{body}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={onStart}>
              {resuming ? "Resume the tour" : welcome ? "Start the tour" : "Show me"}
            </Button>
            {!resuming && (
              <Button size="sm" variant="ghost" onClick={onLater}>
                Not now
              </Button>
            )}
          </div>
        </div>
        {resuming && (
          <Button variant="ghost" size="icon-sm" className="-mt-1 -mr-1.5" onClick={onLater} aria-label="Hide this. The tour stays in Help.">
            <X aria-hidden />
          </Button>
        )}
      </div>
    </section>
  );
}
