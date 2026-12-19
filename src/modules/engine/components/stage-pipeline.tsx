import type { ReactNode } from "react";
import { AlertTriangle, Check } from "lucide-react";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";

export interface PipelineStage {
  key: string;
  /** Stage name in UI type. */
  label: string;
  /** The figure or fact line under the name: "4 of 4 read", "Written 20 Nov". */
  figure: ReactNode;
  state: "done" | "current" | "pending" | "attention";
  /** Rendered under the current stage only: its primary action, or a quiet link. */
  action?: ReactNode;
}

const STATE: Record<PipelineStage["state"], { word: string; tone: StatusTone }> = {
  done: { word: "Done", tone: "success" },
  current: { word: "Next up", tone: "signal" },
  attention: { word: "Needs attention", tone: "warning" },
  pending: { word: "Not started", tone: "muted" },
};

/**
 * Project stepper (DIRECTION-V2 §2): the path from sources to a proposal as numbered steps on
 * one track. A finished step is a green tick with a green connector, the current step a brand
 * number with its action, a step that needs a hand an amber warning, later steps a grey number.
 * Every step also says its state in words. Vertical on phones.
 */
export function StagePipeline({ stages, className }: { stages: PipelineStage[]; className?: string }) {
  return (
    <ol className={cn("grid gap-3 md:grid-flow-col md:auto-cols-fr md:gap-4", className)} aria-label="Project stages">
      {stages.map((s, i) => {
        const st = STATE[s.state];
        return (
          <li key={s.key} className="grid min-w-0 grid-cols-[2rem_minmax(0,1fr)] content-start gap-x-3 md:grid-cols-1 md:gap-y-3">
            <div className="flex items-center gap-2 self-start">
              <span
                className={cn(
                  "grid size-8 shrink-0 place-items-center rounded-full text-cell font-semibold",
                  s.state === "done" && "bg-ok-soft text-ok",
                  s.state === "current" && "bg-signal text-signal-foreground",
                  s.state === "attention" && "bg-warn-soft text-warn",
                  s.state === "pending" && "border border-line-strong bg-slab text-ink-muted",
                )}
                aria-hidden
              >
                {s.state === "done" ? <Check className="size-4" /> : s.state === "attention" ? <AlertTriangle className="size-4" /> : i + 1}
              </span>
              <span aria-hidden className={cn("hidden h-0.5 flex-1 rounded-full md:block", s.state === "done" ? "bg-ok-dot" : "bg-line", i === stages.length - 1 && "md:invisible")} />
            </div>
            <div className="min-w-0 md:pr-2">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className={cn("text-ui font-semibold", s.state === "pending" ? "text-ink-muted" : "text-ink")}>{s.label}</span>
                <StatusBadge tone={st.tone} size="sm">
                  {st.word}
                </StatusBadge>
              </p>
              <p className="tabular mt-1 text-cell text-ink-muted">{s.figure}</p>
              {s.action && <div className="mt-3 flex flex-wrap items-center gap-2">{s.action}</div>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
