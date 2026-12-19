import Link from "next/link";
import { cn } from "@/lib/utils";
import { RUN_FLOW, type RunStatus } from "../calc";

export interface LifecycleStep {
  status: RunStatus;
  by?: string | null;
  at?: Date | null;
}

export type RunLane = "overview" | "remittance" | "transfers" | "reconciliation" | "slips";

/** The five parts of a run page, each owning the states that happen inside it, in plain words (DIRECTION-V3 §10). */
export const LANES: { id: RunLane; label: string; states: RunStatus[]; verb: string }[] = [
  { id: "overview", label: "People and pay", states: ["draft", "in_review", "approved"], verb: "What each person is paid this month" },
  { id: "remittance", label: "Money in", states: ["funded"], verb: "The money sent and what arrived to pay out" },
  { id: "transfers", label: "Transfers", states: ["disbursing"], verb: "Each person’s payment, with proof" },
  { id: "reconciliation", label: "Balance check", states: ["reconciled"], verb: "Every difference is explained before slips go out" },
  { id: "slips", label: "Salary slips", states: ["published", "closed"], verb: "Publish slips and see who confirmed their pay" },
];

export function laneOf(status: RunStatus): RunLane {
  return LANES.find((l) => l.states.includes(status))?.id ?? "overview";
}

/**
 * The run's parts as line-style tabs (DIRECTION-V3 §9 Tabs: sub-pages of one record). Progress lives
 * in the route line above; here each tab only says whether it is done, where the month is now, or
 * still to come, in words as well as a mark. Scrolls sideways on phones without moving the page.
 */
export function RunSwimlane({ runId, status, current }: { runId: string; status: RunStatus; steps?: LifecycleStep[]; timeZone?: string; current: RunLane }) {
  const now = RUN_FLOW.indexOf(status);
  const activeLane = laneOf(status);
  return (
    <nav aria-label="Parts of this payroll month" className="-mx-1 overflow-x-auto px-1">
      <ul className="flex min-w-max gap-1 border-b border-line">
        {LANES.map((lane) => {
          const here = lane.id === current;
          const live = lane.id === activeLane && status !== "closed";
          const done = lane.states.every((s) => RUN_FLOW.indexOf(s) < now) || status === "closed";
          return (
            <li key={lane.id}>
              <Link
                href={lane.id === "overview" ? `/payroll/runs/${runId}` : `/payroll/runs/${runId}?tab=${lane.id}`}
                aria-current={here ? "page" : undefined}
                className={cn(
                  "relative -mb-px flex min-h-11 items-center gap-2 rounded-t-[10px] border-b-2 px-3 text-ui outline-none transition-colors duration-(--dur-hover) ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
                  here ? "border-action font-semibold text-ink" : "border-transparent font-medium text-ink-2 fine:hover:bg-raised fine:hover:text-ink",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "size-2.5 shrink-0 rounded-full",
                    done && "bg-ok-solid",
                    live && "shadow-[0_0_0_2px_var(--action)]",
                    !done && !live && "shadow-[inset_0_0_0_1.5px_var(--neutral-solid)]",
                  )}
                />
                {lane.label}
                <span className="sr-only">{done ? " (done)" : live ? " (now)" : " (still to come)"}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
