import Link from "next/link";
import { ScanSearch } from "lucide-react";
import { Section } from "@/components/shell/section";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DateTimeText } from "@/components/shell/date-time-text";
import { requirePagePermission } from "@/platform/authz";
import { projectOr404 } from "@/modules/clients/page-guard";
import { ProjectLive } from "@/modules/engine/components/project-live";
import { getSpecAssist } from "@/modules/generation/service";
import { startReviewAction } from "@/modules/generation/actions";
import { StartRunButton } from "@/modules/generation/components/estimate";
import { ActiveRunPanel } from "@/modules/generation/components/active-run";
import { FindingsList } from "@/modules/generation/components/findings";
import { GatesList } from "@/modules/generation/components/gates";
import { RewriteRequest, SuggestionList } from "@/modules/generation/components/rewrite";
import { AreaTable, ScoreHeadline } from "@/modules/generation/components/score";

export const metadata = { title: "AI check" };
export const dynamic = "force-dynamic";

/**
 * Engine assistance for one specification: the consistency + blind-reader findings
 * (SPEC-12), section rewrites as accept/reject suggestions (SPEC-05), and the spec-stage
 * ambiguity score with the baseline gates.
 */
export default async function SpecEnginePage({ params, searchParams }: { params: Promise<{ id: string; docId: string }>; searchParams: Promise<{ section?: string; tab?: string }> }) {
  const { id, docId } = await params;
  const { section, tab } = await searchParams;
  const actor = await requirePagePermission("specs.read");
  const data = await projectOr404(id, () => getSpecAssist(actor, id, docId));
  const base = `/projects/${id}/specs/${docId}`;
  const openFindings = data.findings.filter((f) => f.status === "open");
  const readySuggestions = data.suggestions.filter((x) => x.status === "ready" && !x.stale).length;

  return (
    <div className="space-y-6">
      <ProjectLive projectId={id} types={["generation.changed", "run.changed"]} />
      {data.activeRun && <ActiveRunPanel actor={actor} projectId={id} runId={data.activeRun.id} />}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Tabs defaultValue={tab === "rewrite" || section ? "rewrite" : "findings"} className="min-w-0">
          <TabsList>
            <TabsTrigger value="findings">
              Findings {openFindings.length > 0 && <span className="tabular ml-1 text-cell text-ink">{openFindings.length}</span>}
            </TabsTrigger>
            <TabsTrigger value="rewrite">
              Rewrite with AI {readySuggestions > 0 && <span className="tabular ml-1 text-cell text-ink">{readySuggestions}</span>}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="findings" className="mt-5">
          <Section
            variant="plain"
            title={`What AI found before agreement (${openFindings.length} open)`}
            description={
              data.lastReview ? (
                <>
                  Last review pass <DateTimeText value={data.lastReview.finishedAt ?? data.lastReview.createdAt} timeZone={actor.timezone} />. The fresh-eyes reader sees only what a developer would get: glossary, people involved, scope, quality targets and the module.
                </>
              ) : (
                "AI has not read this draft yet. It looks for rules that clash and for gaps, and lists what a developer would have to guess. A person decides."
              )
            }
            actions={
              data.canRun ? (
                <StartRunButton
                  label={data.lastReview ? "Ask AI to check again" : "Ask AI to check"}
                  title="AI check for clashes and gaps"
                  description="AI reads the draft as it is now. It replaces the last findings; ones you dismissed stay dismissed."
                  estimate={data.reviewEstimate}
                  action={startReviewAction}
                  input={{ projectId: id, documentId: docId }}
                  projectId={id}
                  variant={data.lastReview ? "outline" : "default"}
                  disabled={Boolean(data.activeRun)}
                  disabledReason="A review or generation run is in progress"
                  icon={<ScanSearch data-icon="inline-start" />}
                />
              ) : null
            }
          >
            <FindingsList findings={data.findings} canAct={data.canRun} readerHref={base} />
          </Section>
          </TabsContent>

          <TabsContent value="rewrite" className="mt-5">
          <Section variant="plain" title="Rewrite a section with the engine" description="The result is a suggestion: you see the difference block by block and decide. Human edits are never replaced unless you tick them.">
            <div className="space-y-5">
              <div className="slab p-5">
                <RewriteRequest projectId={id} documentId={docId} sections={data.sections} estimate={data.rewriteEstimate} canEdit={data.canEdit && data.canRun} lockReason={data.lockReason} initialHeading={section} />
              </div>
              <SuggestionList suggestions={data.suggestions} canEdit={data.canEdit && data.canRun} timeZone={actor.timezone} />
            </div>
          </Section>
          </TabsContent>
        </Tabs>

        <aside className="min-w-0 space-y-6">
          <div className="slab p-5">
            <ScoreHeadline score={data.score} label="Spec ambiguity" />
            <p className="mt-2 text-cell text-ink-muted">
              Computed from the draft, open questions and open findings. The formula is on the{" "}
              <Link href={`/projects/${id}/elicitation?tab=score`} className="rounded-xs underline underline-offset-[0.2em] fine:hover:text-ink">
                Elicitation score tab
              </Link>
              .
            </p>
          </div>
          <Section variant="plain" title="Ready to agree" description={`${data.gates.failing} of ${data.gates.gates.length} checks need a fix. Only the checks on the Read tab decide agreement; the advice checks show what a reviewer will ask.`}>
            <GatesList gates={data.gates.gates} />
          </Section>
          <Section variant="plain" title="By area">
            <AreaTable score={data.score} />
          </Section>
        </aside>
      </div>
    </div>
  );
}
