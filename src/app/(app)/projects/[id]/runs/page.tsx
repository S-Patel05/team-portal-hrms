import { Activity } from "lucide-react";
import { EmptyState } from "@/components/shell/empty-state";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { listRuns } from "@/modules/engine/runs";
import { RunsTable } from "@/modules/engine/components/runs-table";
import { ProjectLive } from "@/modules/engine/components/project-live";
import { projectOr404 } from "@/modules/clients/page-guard";

export const metadata = { title: "AI activity" };

/** Operate (DIRECTION.md §11.9): every piece of background work as an operate table; live rows draw the saving hairline. */
export default async function RunsPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageActor();
  const { id } = await params;
  const runs = await projectOr404(id, () => listRuns(actor, id, { limit: 100 }));
  const showCost = can(actor, "projects.manage") || can(actor, "ai.manage");
  const live = runs.filter((r) => r.status === "queued" || r.status === "running").length;
  const failed = runs.filter((r) => r.status === "failed" || r.status === "stopped_budget").length;
  return (
    <div className="space-y-4">
      <ProjectLive projectId={id} types={["run.changed"]} />
      <p className="text-body text-ink">
        {runs.length === 0
          ? "AI has not done any work here yet."
          : `${runs.length} AI ${runs.length === 1 ? "job" : "jobs"} on this project${live ? `, ${live} running now` : ""}.${failed ? ` ${failed} stopped early and ${failed === 1 ? "needs" : "need"} a look.` : ""}`}{" "}
        <span className="text-ink-2">Jobs keep going if you leave this page.</span>
      </p>
      {runs.length === 0 ? (
        <EmptyState icon={Activity} hue="blue" title="No AI jobs yet." description="Adding a source, asking AI a question or writing a brief starts a job. You can follow each one here, step by step." />
      ) : (
        <RunsTable
          projectId={id}
          timeZone={actor.timezone}
          showCost={showCost}
          rows={runs.map((r) => ({
            id: r.id,
            kind: r.kind,
            title: r.title,
            status: r.status,
            progress: r.progress,
            currentStep: r.currentStep,
            spentMicros: r.spentMicros,
            requestedByName: r.requestedByName,
            createdAt: r.createdAt.toISOString(),
            finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
            error: r.error,
          }))}
        />
      )}
    </div>
  );
}
