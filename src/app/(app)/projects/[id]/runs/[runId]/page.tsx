import Link from "next/link";
import { notFound } from "next/navigation";
import { KeyValueGrid } from "@/components/shell/key-value-grid";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { isAppError } from "@/platform/errors";
import { getRunDetail } from "@/modules/engine/runs";
import { RUN_KIND_LABELS, RUN_STATUS_LABELS, RUN_STATUS_TONES } from "@/modules/engine/labels";
import { formatMicros } from "@/modules/ai/types";
import { RunLive } from "@/modules/engine/components/run-live";
import { CancelRunButton, ResumeRunButton } from "@/modules/engine/components/engine-buttons";

export const metadata = { title: "AI job" };

function duration(a: Date | null, b: Date | null) {
  if (!a) return null;
  const ms = (b ?? new Date()).getTime() - a.getTime();
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}

/** Operate (DIRECTION.md §11.9): steps as ledger rows with the live headline; Resume is the one node on a stopped run. */
export default async function RunPage({ params }: { params: Promise<{ id: string; runId: string }> }) {
  const actor = await requirePageActor();
  const { id, runId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(runId)) notFound();
  let data;
  try {
    data = await getRunDetail(actor, runId);
  } catch (err) {
    if (isAppError(err) && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }
  const { run, steps, access, requestedByName } = data;
  if (run.projectId !== id) notFound();
  const active = run.status === "queued" || run.status === "running";
  const showCost = can(actor, "projects.manage") || can(actor, "ai.manage");
  const canCancel = active && access.contribute && (access.manage || run.requestedBy === actor.employeeId);
  const canResume = ["failed", "stopped_budget", "cancelled"].includes(run.status) && access.contribute && (run.status !== "stopped_budget" || access.manage) && run.kind !== "chat_reply";

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <p className="text-cell text-ink-2">
            <Link href={`/projects/${id}/runs`} className="underline-offset-[0.2em] decoration-line-strong fine:hover:text-ink fine:hover:underline">
              AI activity
            </Link>{" "}
            <span aria-hidden className="text-line-strong">
              /
            </span>{" "}
            {RUN_KIND_LABELS[run.kind] ?? run.kind}
          </p>
          <h2 className="kw-head mt-1 break-words text-ink">{run.title}</h2>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-cell text-ink-2">
            <StatusBadge tone={RUN_STATUS_TONES[run.status]}>{RUN_STATUS_LABELS[run.status]}</StatusBadge>
            <span>
              Asked for by {requestedByName ?? "System"} · <DateTimeText value={run.createdAt} timeZone={actor.timezone} format="datetime" />
            </span>
          </p>
        </div>
        <div className="flex gap-2 md:pb-1">
          {canCancel && <CancelRunButton runId={run.id} />}
          {canResume && <ResumeRunButton runId={run.id} />}
        </div>
      </div>

      {run.error && (
        <p role="status" className={`flex items-start gap-2 text-body ${run.status === "stopped_budget" ? "text-warn" : "text-bad-ink"}`}>
          <span className="glyph mt-[0.45em]" data-shape={run.status === "stopped_budget" ? "half" : "slash"} style={{ "--glyph-color": run.status === "stopped_budget" ? "var(--warn)" : "var(--bad)" } as React.CSSProperties} aria-hidden />
          <span>
            {run.error}
            {canResume && <span className="text-ink-2"> Finished steps are kept. Resume carries on from the last one.</span>}
          </span>
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[7fr_5fr]">
        <div className="min-w-0">
          <RunLive
            key={`${run.id}:${run.status}:${run.progress}`}
            runId={run.id}
            active={active}
            showCost={showCost}
            initialSpent={run.spentMicros}
            capMicros={run.capMicros}
            initialSteps={steps.map((s) => ({ key: s.stepKey, label: s.label, status: s.status, error: s.error, attempt: s.attempt }))}
          />
        </div>
        <div className="min-w-0 space-y-5">
          <Section title="Run" index={4}>
            <KeyValueGrid
              columns={1}
              items={[
                { label: "Asked for", value: <DateTimeText value={run.createdAt} timeZone={actor.timezone} format="datetime" /> },
                { label: "Finished", value: run.finishedAt ? <DateTimeText value={run.finishedAt} timeZone={actor.timezone} format="datetime" /> : active ? "Still running" : null },
                { label: "Duration", value: duration(run.startedAt, run.finishedAt) },
                ...(showCost
                  ? [
                      { label: "AI cost", value: <span className="tabular">{formatMicros(run.spentMicros)}</span> },
                      { label: "Cost limit for this job", value: <span className="tabular">{formatMicros(run.capMicros)}</span> },
                    ]
                  : []),
              ]}
            />
          </Section>
          <Section title="How AI jobs work" variant="plain" index={5}>
            <p className="max-w-[52ch] text-cell text-ink">Each step saves its result before the next one starts. If the server restarts, the job carries on from the last finished step. If the job would go over its cost limit or the monthly AI budget, it stops first, and a manager can resume it.</p>
          </Section>
        </div>
      </div>
    </div>
  );
}
