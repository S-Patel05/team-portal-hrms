"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { Ledger } from "@/components/shell/ledger";
import { Section } from "@/components/shell/section";
import { formatMicros } from "@/modules/ai/types";
import { cn } from "@/lib/utils";

export interface StepItem {
  key: string;
  label: string;
  status: "pending" | "queued" | "running" | "succeeded" | "failed" | "skipped";
  error: string | null;
  attempt: number;
}

interface RunEvent {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

const MARK: Record<StepItem["status"], { tone: StatusTone; word: string }> = {
  pending: { tone: "neutral", word: "Waiting" },
  queued: { tone: "neutral", word: "Waiting to start" },
  running: { tone: "info", word: "Running" },
  succeeded: { tone: "success", word: "Done" },
  failed: { tone: "danger", word: "Failed" },
  skipped: { tone: "muted", word: "Skipped" },
};

/**
 * Live run view (ENG-08, DIRECTION.md §11.9): replays the run's event log over SSE and keeps
 * following it. Steps are rows with a coloured status badge (icon + word); progress is an 8px
 * segmented bar (done green · running blue, pulsing while live · failed red · remaining grey)
 * while the run is live; output and the event log sit in Slab 2 scroll areas at Cell size.
 */
export function RunLive({ runId, initialSteps, initialSpent, capMicros, showCost, active }: { runId: string; initialSteps: StepItem[]; initialSpent: number; capMicros: number; showCost: boolean; active: boolean }) {
  const router = useRouter();
  const [steps, setSteps] = useState(initialSteps);
  const [spent, setSpent] = useState(initialSpent);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [output, setOutput] = useState<Record<string, string>>({});
  const [log, setLog] = useState<RunEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const outRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    const es = new EventSource(`/api/engine/runs/${runId}/events`);
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.addEventListener("run", (e) => {
      let ev: RunEvent;
      try {
        ev = JSON.parse((e as MessageEvent).data) as RunEvent;
      } catch {
        return;
      }
      const key = typeof ev.payload.stepKey === "string" ? ev.payload.stepKey : null;
      if (ev.type === "delta" && key) {
        // reset: the AI chain started this step's answer over on another credential.
        setOutput((o) => ({ ...o, [key]: ev.payload.reset === true ? "" : (o[key] ?? "") + String(ev.payload.text ?? "") }));
        return;
      }
      setLog((l) => (l.some((x) => x.seq === ev.seq) ? l : [...l, ev].slice(-200)));
      if (ev.type === "usage" && typeof ev.payload.spentMicros === "number") setSpent(ev.payload.spentMicros);
      if (ev.type === "step.progress" && key) setNotes((n) => ({ ...n, [key]: String(ev.payload.note ?? "") }));
      const map: Record<string, StepItem["status"]> = {
        "step.queued": "queued",
        "step.started": "running",
        "step.succeeded": "succeeded",
        "step.failed": "failed",
        "step.retrying": "queued",
      };
      if (key && map[ev.type]) {
        setSteps((s) =>
          s.map((st) =>
            st.key === key
              ? { ...st, status: map[ev.type], error: ev.type === "step.failed" || ev.type === "step.retrying" ? String(ev.payload.message ?? "") : st.error, attempt: typeof ev.payload.attempt === "number" ? ev.payload.attempt : st.attempt }
              : st,
          ),
        );
      }
    });
    es.addEventListener("end", () => {
      es.close();
      setConnected(false);
      router.refresh();
    });
    return () => es.close();
  }, [runId, router]);

  const running = steps.find((s) => s.status === "running");
  const lastOutputKey = useMemo(() => {
    const keys = Object.keys(output);
    return running && output[running.key] ? running.key : keys[keys.length - 1];
  }, [output, running]);

  useEffect(() => {
    const el = outRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [output]);

  const done = steps.filter((s) => s.status === "succeeded" || s.status === "skipped").length;
  const nowIndex = steps.findIndex((s) => s.status === "running");
  const headline = running
    ? `AI is ${running.label.replace(/^./, (c) => c.toLowerCase())}${notes[running.key] ? ` · ${notes[running.key]}` : ""}`
    : active
      ? "Starting in a moment"
      : `${done} of ${steps.length} ${steps.length === 1 ? "step" : "steps"} done`;

  return (
    <div className="space-y-5">
      <Section
        title="Steps"
        count={`${done} of ${steps.length}`}
        index={1}
        actions={
          <span className="flex items-center gap-3 text-cell text-ink-2">
            {showCost && (
              <span className="tabular">
                {formatMicros(spent)} of {formatMicros(capMicros)} cap
              </span>
            )}
            {active && (
              <StatusBadge tone={connected ? "success" : "warning"} size="sm">
                {connected ? "Live" : "Reconnecting"}
              </StatusBadge>
            )}
          </span>
        }
      >
        <p className="text-body text-ink" aria-live="polite">
          {headline}
        </p>
        <div className="mt-3 flex h-2 gap-0.5" role="img" aria-label={`${done} of ${steps.length} steps done`}>
          {steps.map((s, i) => (
            <span
              key={s.key}
              className={cn(
                "relative min-w-0 flex-1 rounded-full",
                s.status === "succeeded" || s.status === "skipped" ? "bg-ok-dot" : s.status === "running" ? "bg-info-dot" : s.status === "failed" ? "bg-bad-dot" : "bg-slab-2",
              )}
            >
              {active && i === nowIndex && <span aria-hidden className="absolute inset-0 animate-pulse rounded-full bg-info-dot motion-reduce:animate-none" />}
            </span>
          ))}
        </div>
        <Ledger className="mt-4">
          {steps.map((s) => {
            const m = MARK[s.status];
            return (
              <div key={s.key} className="ledger-row">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="min-w-0">
                    <p className={cn("truncate text-body", s.status === "pending" || s.status === "queued" ? "text-ink-2" : "text-ink")}>{s.label}</p>
                    {s.status === "running" && notes[s.key] && <p className="truncate text-cell text-ink-2">{notes[s.key]}</p>}
                    {s.error && (s.status === "failed" || s.status === "queued") && <p className="text-cell text-bad-ink">{s.error}</p>}
                  </div>
                </div>
                <StatusBadge tone={m.tone} size="sm" className="shrink-0">
                  {m.word}
                  {s.attempt > 1 ? ` · attempt ${s.attempt}` : ""}
                </StatusBadge>
              </div>
            );
          })}
        </Ledger>
      </Section>

      {lastOutputKey && output[lastOutputKey] && (
        <Section title="What AI is writing" index={2}>
          <pre ref={outRef} className="max-h-80 overflow-auto rounded-sm bg-slab-2 p-4 font-sans text-cell leading-[1.5] whitespace-pre-wrap text-ink">
            {output[lastOutputKey]}
          </pre>
        </Section>
      )}

      <Section title="Step-by-step log" count={log.length || undefined} index={3}>
        {log.length === 0 ? (
          <p className="text-body text-ink-2">{active ? "Events appear here as they happen." : "Replaying the recorded events…"}</p>
        ) : (
          <ol className="max-h-72 space-y-1 overflow-auto rounded-sm bg-slab-2 p-3 text-cell">
            {log.map((e) => (
              <li key={e.seq} className="flex gap-3">
                <span className="tabular w-10 shrink-0 text-ink-2">{e.seq}</span>
                <span className="w-36 shrink-0 font-medium text-ink">{e.type}</span>
                <span className="min-w-0 truncate text-ink-2">
                  {String(e.payload.label ?? e.payload.note ?? e.payload.message ?? (typeof e.payload.costMicros === "number" && showCost ? formatMicros(e.payload.costMicros) : ""))}
                </span>
              </li>
            ))}
          </ol>
        )}
      </Section>
    </div>
  );
}
