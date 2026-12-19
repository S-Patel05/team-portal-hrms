import type { ReactNode } from "react";
import { Check, Coffee, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type RouteState = "done" | "now" | "todo" | "break" | "wait" | "blocked";

export interface RouteStation {
  key: string;
  /** What happens at this station ("Clocked in", "End-of-day report due"). */
  name: ReactNode;
  /** When, in words ("9:04 AM · Office", "Due 6:00 PM"). */
  when?: ReactNode;
  state: RouteState;
  /** Optional glyph inside the dot (done stations draw a tick by default). */
  icon?: LucideIcon;
}

/** Words for screen readers: the state never rides on colour or shape alone. */
const STATE_WORD: Record<RouteState, string> = {
  done: "Done",
  now: "Now",
  todo: "Still to come",
  break: "Break",
  wait: "Waiting",
  blocked: "Needs a fix",
};

function Stations({ stations, orientation, className, label }: { stations: RouteStation[]; orientation: "horizontal" | "vertical"; className?: string; label: string }) {
  return (
    <ol aria-label={label} data-orientation={orientation} className={cn("kw-route", className)}>
      {stations.map((s) => {
        const Icon = s.icon ?? (s.state === "done" ? Check : s.state === "break" ? Coffee : s.state === "blocked" ? TriangleAlert : null);
        return (
          <li key={s.key} data-state={s.state} className="kw-route__station" aria-current={s.state === "now" ? "step" : undefined}>
            <span className="kw-route__dot" aria-hidden>
              {Icon && s.state !== "now" ? <Icon /> : null}
            </span>
            <span className="sr-only">{STATE_WORD[s.state]}: </span>
            <span className="kw-route__name">{s.name}</span>
            {s.when && <span className="kw-route__when">{s.when}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Route line (DIRECTION-V3 §4.9, §9): one drawing for every process (the day, a leave request, payroll
 * steps, a project's stage), in LINE FORM so it survives grayscale, colour blindness and forced colours:
 * done = solid with a tick · break = hatched · still to come = dashed · waiting = striped · now = a ring in
 * the action colour with the time as a word · blocked = golden with an alert. Words and times sit under
 * every station. It must never show an event that has not happened as done.
 *
 * `orientation="responsive"` draws it horizontally from 768px and as a vertical list on phones.
 */
export function RouteLine({
  stations,
  orientation = "responsive",
  label,
  className,
}: {
  stations: RouteStation[];
  orientation?: "horizontal" | "vertical" | "responsive";
  /** Accessible name of the list ("Your day"). */
  label: string;
  className?: string;
}) {
  if (stations.length === 0) return null;
  if (orientation !== "responsive") return <Stations stations={stations} orientation={orientation} className={className} label={label} />;
  return (
    <>
      <Stations stations={stations} orientation="vertical" className={cn("md:hidden", className)} label={label} />
      <Stations stations={stations} orientation="horizontal" className={cn("hidden md:grid", className)} label={label} />
    </>
  );
}
