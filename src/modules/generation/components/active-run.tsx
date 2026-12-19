import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { Actor } from "@/platform/authz/actor";
import { can } from "@/platform/authz/policy";
import { RunLive } from "@/modules/engine/components/run-live";
import { CancelRunButton } from "@/modules/engine/components/engine-buttons";
import { runSteps } from "../server/page-data";

/** Progress of the run in flight, streamed over SSE (ENG-08). Leaving the page does not stop it. */
export async function ActiveRunPanel({ actor, projectId, runId }: { actor: Actor; projectId: string; runId: string }) {
  const { run, steps, access } = await runSteps(actor, runId);
  const active = run.status === "queued" || run.status === "running";
  const showCost = can(actor, "projects.manage") || can(actor, "ai.manage");
  return (
    <section aria-labelledby="active-run-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="active-run-title" className="kw-sub text-ink">
          Running now · {run.title}
        </h2>
        <div className="flex items-center gap-2">
          {active && access.contribute && (access.manage || run.requestedBy === actor.employeeId) && <CancelRunButton runId={run.id} />}
          <Button variant="quiet" asChild>
            <Link href={`/projects/${projectId}/runs/${run.id}`}>Run details →</Link>
          </Button>
        </div>
      </div>
      <RunLive key={`${run.id}:${run.status}`} runId={run.id} active={active} showCost={showCost} initialSpent={run.spentMicros} capMicros={run.capMicros} initialSteps={steps} />
    </section>
  );
}
