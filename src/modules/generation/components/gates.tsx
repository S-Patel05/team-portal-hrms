import { CircleCheck, CircleX } from "lucide-react";
import type { ExtendedGateResult } from "../model/scoring";

/** The 8 baseline gates plus the blind-reader check, each with the rule it applies and what fails it. */
export function GatesList({ gates }: { gates: ExtendedGateResult[] }) {
  return (
    <ol className="divide-y rounded-xl border bg-card">
      {gates.map((g) => (
        <li key={g.id} className="px-4 py-3">
          <details>
            <summary className="flex cursor-pointer items-start gap-3 focus-visible:outline-2 focus-visible:outline-ring">
              {g.passed ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> : <CircleX className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />}
              <span className="min-w-0 flex-1">
                <span className="text-sm font-medium">
                  {g.number}. {g.title}
                </span>
                <span className="sr-only">{g.passed ? " passes" : " fails"}</span>
                <span className="block text-xs text-muted-foreground">
                  {g.passed ? "Passes" : `${g.issues.length} issue${g.issues.length === 1 ? "" : "s"}`}
                  {g.enforcedBySpecs ? " · enforced at baseline" : " · advisory before baseline"}
                </span>
              </span>
            </summary>
            <p className="mt-2 pl-7 text-xs text-muted-foreground">{g.rule}</p>
            {g.issues.length > 0 && (
              <ul className="mt-2 space-y-1 pl-7 text-xs">
                {g.issues.slice(0, 12).map((i, n) => (
                  <li key={n}>{i.label}</li>
                ))}
                {g.issues.length > 12 && <li className="text-muted-foreground">and {g.issues.length - 12} more</li>}
              </ul>
            )}
          </details>
        </li>
      ))}
    </ol>
  );
}
