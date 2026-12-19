"use client";

import { Check, Compass, Play, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { resetToursAction } from "../actions";
import { stepsFor, tourStatusLabel, visibleTours } from "../state";
import { startTour, tourStore, useTourSnapshot } from "../store";
import { TOURS } from "../tours";

/**
 * Help → Tours: every tour for this person with where they are in it, and a way to see the page
 * offers again. Starting a tour closes Help (`onStart`) so the spotlight has the page.
 */
export function TourHelpSection({ onStart }: { onStart: () => void }) {
  const snap = useTourSnapshot();
  if (!snap.ready || !snap.audience) return null;
  const audience = snap.audience;
  const tours = visibleTours(TOURS, audience, "app");
  if (!tours.length) return null;
  const pageTours = visibleTours(TOURS, audience, "page");
  const touched = Object.keys(snap.progress).length > 0;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-ui font-normal text-ink-2">Short walks through the real pages. Stop with Esc at any time; a tour picks up where you left it.</p>
      <ul className="flex flex-col">
        {tours.map((t) => {
          const total = stepsFor(t, audience).length;
          const s = tourStatusLabel(snap.progress[t.id], total);
          return (
            <li key={t.id} className="flex min-h-14 items-center gap-3 border-t border-line py-2.5 first:border-t-0">
              <span
                aria-hidden
                className={cn("grid size-7 shrink-0 place-items-center rounded-full", s.done ? "bg-ok-solid text-surface" : "border-[1.5px] border-dashed border-line-control text-ink-2")}
              >
                {s.done ? <Check className="size-4 stroke-[3]" /> : <Compass className="size-3.5" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-ui font-semibold text-ink">{t.title}</span>
                <span className="block text-meta text-ink-2">
                  About {t.minutes} min · {s.label}
                </span>
              </span>
              <Button
                size="sm"
                variant={s.inProgress ? "tonal" : "outline"}
                aria-label={`${s.inProgress ? "Resume" : s.done ? "Take again" : "Start"}: ${t.title}`}
                onClick={() => {
                  onStart();
                  // Let the sheet close and hand the page back before the spotlight looks for it.
                  window.setTimeout(() => startTour(t.id, s.done ? 0 : undefined), 220);
                }}
              >
                {s.done ? <RotateCcw aria-hidden /> : <Play aria-hidden />}
                {s.inProgress ? "Resume" : s.done ? "Again" : "Start"}
              </Button>
            </li>
          );
        })}
      </ul>
      {pageTours.length > 0 && touched && !snap.readOnly && (
        <div>
          <Button
            variant="quiet"
            size="sm"
            onClick={async () => {
              const before = snap.progress;
              tourStore.set({ progress: {} });
              const res = await resetToursAction({});
              if (!res.ok) {
                tourStore.set({ progress: before });
                return;
              }
              toast.success("Tours reset", { description: "Each page offers its short tour again on your next visit." });
            }}
          >
            <RotateCcw aria-hidden /> Show every tour offer again
          </Button>
        </div>
      )}
    </div>
  );
}
