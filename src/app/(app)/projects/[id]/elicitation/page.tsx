import Link from "next/link";
import { ArrowRight, FilePlus2, ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { DateTimeText } from "@/components/shell/date-time-text";
import { requirePageActor } from "@/platform/authz";
import { projectOr404 } from "@/modules/clients/page-guard";
import { ProjectLive } from "@/modules/engine/components/project-live";
import { EngineMobileNode } from "@/modules/engine/components/engine-mobile-node";
import { getElicitation } from "@/modules/generation/service";
import { listContactNames, listTeamPeople } from "@/modules/generation/server/page-data";
import { ActiveRunPanel } from "@/modules/generation/components/active-run";
import { StartRunButton } from "@/modules/generation/components/estimate";
import { AreaTable, FormulaCard, ScoreHeadline, ScoreHistory } from "@/modules/generation/components/score";
import { UnderstandingView } from "@/modules/generation/components/understanding-view";
import { QuestionRegister } from "@/modules/generation/components/question-register";
import { ModulesEditor, TeamNotes } from "@/modules/generation/components/modules-editor";
import { VerificationSummary } from "@/modules/generation/components/verification";
import { startElicitationAction, startSpecAction } from "@/modules/generation/actions";

export const metadata = { title: "Analysis" };
export const dynamic = "force-dynamic";

/**
 * Operate (DIRECTION.md §11.9, award bar 1–4): a focused Q&A. The ambiguity score is drawn
 * first, the next step beside it carries the one node, then the register, the understanding,
 * the score's workings and the modules.
 */
export default async function ElicitationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const actor = await requirePageActor();
  const { id } = await params;
  const { tab } = await searchParams;
  const data = await projectOr404(id, () => getElicitation(actor, id));
  const [contacts, team] = await Promise.all([listContactNames(actor, id), listTeamPeople(actor, id)]);
  const { understanding: u, score } = data;
  const open = data.questions.filter((q) => q.status === "open");
  const openBlocking = open.filter((q) => q.blocking).length;
  const answered = data.questions.filter((q) => q.status === "answered" || q.status === "assumed").length;
  const busy = Boolean(data.activeRun);
  const canGenerateSpec = data.canRun && Boolean(u) && data.modules.length > 0 && actor.permissions.has("specs.edit");
  const areas = [...new Set(["goals", "scope", "people", "data", "integrations", "nfr", "operations", ...(u?.data.modules.map((m) => m.code) ?? []), ...data.modules.map((m) => m.code)])];
  const proposedModules = data.modules.length
    ? data.modules
    : (u?.data.modules.map((m) => ({ code: m.code, name: m.name, classification: m.classification, purpose: m.purpose, confirmedBy: "" })) ?? []);
  const defaultTab = ["understanding", "questions", "score", "spec"].includes(tab ?? "") ? tab! : u ? (open.length ? "questions" : "understanding") : "understanding";

  // The one decisive step on this screen, in words, and which button is the node.
  const step = !u ? "analyse" : openBlocking > 0 ? "answer" : !data.modules.length ? "modules" : data.spec ? "review" : "generate";
  const nextStep = busy
    ? "AI is working on this project now. Answers you record are used in the next round."
    : !u
      ? data.sources.total === 0
        ? "Add a source first. Analysis starts from what the client gave you: transcripts, emails, spreadsheets or documents."
        : `Analyse the ${data.sources.total} ${data.sources.total === 1 ? "source" : "sources"} to see what AI understood and the first questions to ask.`
      : openBlocking > 0
        ? `Get answers to ${openBlocking} blocking ${openBlocking === 1 ? "question" : "questions"}, then run another round.`
        : !data.modules.length
          ? "Confirm the list of modules, then write the specification."
          : data.spec
            ? "Read the specification and check what AI flagged in it."
            : "Write the specification from the confirmed modules.";

  const analyse = data.canRun && (
    <StartRunButton
      label={u ? "Run another round" : "Analyse sources"}
      title={u ? "Run another analysis round" : "Analyse this project’s sources"}
      description="AI reads any new source safely, updates what it understood with every answer you recorded, scores what is still unclear and suggests the next questions."
      estimate={data.estimates.elicit}
      action={startElicitationAction}
      input={{ projectId: id }}
      projectId={id}
      variant={step === "analyse" ? "node" : "outline"}
      disabled={busy || data.sources.total === 0}
      disabledReason={busy ? "AI is already working on this project." : "Add a source first."}
    />
  );
  const generate = u && data.canRun && (
    <StartRunButton
      label={data.spec ? "Write the spec again" : "Write the spec"}
      title="Write the specification"
      description={
        <>
          AI writes every standard section and one section per confirmed module. It checks every client quote against the sources, numbers each requirement, links each one to where it came from, and then checks the whole spec for gaps and clashes.
          {data.spec && !data.spec.editedSinceGeneration ? " The current generated draft has not been edited, so it is replaced." : data.spec ? " The current draft has human edits, so a new document is created and the old one stays as it is." : ""}
        </>
      }
      estimate={data.estimates.spec}
      action={startSpecAction}
      input={{ projectId: id }}
      projectId={id}
      variant={step === "generate" ? "node" : "outline"}
      disabled={busy || !canGenerateSpec}
      disabledReason={busy ? "AI is already working on this project." : "Confirm the modules first."}
      ack={openBlocking > 0 ? { field: "override", label: `${openBlocking} blocking ${openBlocking === 1 ? "question is" : "questions are"} still open. Write it anyway: ${openBlocking === 1 ? "it is" : "they are"} written into the spec as open questions, and the spec cannot become the agreed version until they are answered.` } : null}
    />
  );

  return (
    <div className="space-y-6">
      <ProjectLive projectId={id} types={["generation.changed", "run.changed", "sources.changed"]} />
      <EngineMobileNode label={step === "answer" ? "Answer questions" : "Analysis"} href={`/projects/${id}/elicitation?tab=${step === "answer" ? "questions" : "spec"}`} icon="answer" />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Section title="How clear is this project?" description={score ? "Lower is clearer. AI scores it from the open questions, what it understood and the spec." : undefined} index={1}>
          {score ? (
            <>
              <ScoreHeadline score={score} label="Unclear score" />
              <div className="mt-5 border-t border-line pt-4">
                <ScoreHistory points={data.history.filter((h) => h.stage === "understanding")} timeZone={actor.timezone} />
              </div>
            </>
          ) : (
            <p className="max-w-[52ch] text-body text-ink-2">Not scored yet. After AI analyses the sources, this shows what is still unclear in each area and the questions that would settle it.</p>
          )}
        </Section>

        <Section title="Next step" index={2}>
          <p className="max-w-[52ch] text-body text-ink">{nextStep}</p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {analyse}
            {generate}
            {data.spec && (
              <Button variant="quiet" asChild>
                <Link href={`/projects/${id}/specs/${data.spec.documentId}`}>
                  Open spec <ArrowRight data-icon="inline-end" />
                </Link>
              </Button>
            )}
          </div>
          <Ledger className="mt-5 border-t border-line-strong">
            <LedgerRow label="Open questions that block the spec" value={openBlocking} state={openBlocking > 0 ? <StatusBadge tone="danger">Blocking</StatusBadge> : undefined} />
            <LedgerRow label="All open questions" value={open.length} />
            <LedgerRow label="Answered or assumed" value={answered} />
            <LedgerRow label="Sources read" value={`${data.sources.ready} of ${data.sources.total}`} state={data.sources.unread > 0 ? <StatusBadge tone="warning">{data.sources.unread} still to read</StatusBadge> : undefined} />
          </Ledger>
        </Section>
      </div>

      {data.activeRun && <ActiveRunPanel actor={actor} projectId={id} runId={data.activeRun.id} />}

      {!u ? (
        data.sources.total === 0 ? (
          <EmptyState
            icon={FilePlus2} hue="blue"
            title="No sources yet."
            description="Add them on the Sources tab, then come back to analyse them."
            action={
              <Button variant="outline" asChild>
                <Link href={`/projects/${id}/sources`}>Add sources</Link>
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={ListChecks} hue="blue"
            title="Not analysed yet."
            description="AI turns the sources into goals, roles, systems, modules, data, links to other systems and limits, each tied to the words it came from. Then it scores what is still unclear and suggests questions to ask."
          />
        )
      ) : (
        <Tabs defaultValue={defaultTab}>
          <TabsList className="max-w-full justify-start overflow-x-auto [&>*]:shrink-0">
            <TabsTrigger value="questions">
              Questions {open.length > 0 && <span className="tabular ml-1.5 text-cell text-ink-2">{open.length}</span>}
            </TabsTrigger>
            <TabsTrigger value="understanding">What AI understood</TabsTrigger>
            <TabsTrigger value="score">Unclear score</TabsTrigger>
            <TabsTrigger value="spec">Modules and spec</TabsTrigger>
          </TabsList>

          <TabsContent value="questions" className="mt-5">
            <QuestionRegister projectId={id} questions={data.questions} canRun={data.canRun} contacts={contacts} team={team} areas={areas} />
          </TabsContent>

          <TabsContent value="understanding" className="mt-5 space-y-4">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-cell text-ink-2">
              <span>
                Version {u.version} · <DateTimeText value={u.createdAt} timeZone={actor.timezone} />
                {u.createdByName ? ` · ${u.createdByName}` : ""}
              </span>
              {u.model && <span>Model {u.model}</span>}
              <span>{u.promptVersion}</span>
              <span className="tabular">
                Evidence verified {u.checks.reduce((s, c) => s + c.verified, 0)} of {u.checks.reduce((s, c) => s + c.total, 0)}
              </span>
            </p>
            {u.digestWarnings.length > 0 && (
              <p role="status" className="flex items-start gap-2 text-body font-semibold text-wait-ink">
                <span className="glyph mt-[0.45em]" data-shape="half" style={{ "--glyph-color": "var(--wait-solid)" } as React.CSSProperties} aria-hidden />
                <span>
                  Some quotes AI took were not found in the source text: {u.digestWarnings.map((w) => `${w.title} (${w.failed} of ${w.total})`).join("; ")}. Those facts are kept, but they cannot support a requirement the client stated.
                </span>
              </p>
            )}
            <UnderstandingView data={u.data} evidence={u.evidence} checks={u.checks} />
          </TabsContent>

          <TabsContent value="score" className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
            <Section title="Unclear score by area" description="Open a row to see what makes up its score.">
              {score && <AreaTable score={score} />}
            </Section>
            <Section title="How the score is computed">
              <FormulaCard />
            </Section>
          </TabsContent>

          <TabsContent value="spec" className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
            <Section title="Modules" description="Keep, Connect, Automate or Build">
              <ModulesEditor projectId={id} initial={proposedModules} proposed={!data.modules.length} confirmed={data.modulesConfirmedAt ? `by ${data.modulesConfirmedByName ?? "the team"}` : null} canRun={data.canRun} />
            </Section>
            <div className="space-y-6">
              <Section title="Specification">
                {data.spec ? (
                  <div className="space-y-3">
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <Link href={`/projects/${id}/specs/${data.spec.documentId}`} className="text-body text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline">
                        {data.spec.title}
                      </Link>
                      <span className="tabular text-cell text-ink-2">{data.spec.docCode}</span>
                      {data.spec.baselined ? <StatusBadge tone="success">Agreed version</StatusBadge> : data.spec.editedSinceGeneration ? <StatusBadge tone="info">Edited by the team</StatusBadge> : <StatusBadge tone="neutral">As generated</StatusBadge>}
                    </p>
                    {data.spec.generatedAt && (
                      <p className="text-cell text-ink-2">
                        Written <DateTimeText value={data.spec.generatedAt} timeZone={actor.timezone} />
                      </p>
                    )}
                    <VerificationSummary rows={data.spec.verification} />
                    <Button size="sm" variant="outline" asChild>
                      <Link href={`/projects/${id}/specs/${data.spec.documentId}/engine`}>What AI flagged</Link>
                    </Button>
                  </div>
                ) : (
                  <p className="max-w-[52ch] text-body text-ink-2">Not written yet. Confirm the modules, then use Write the spec. Blocking questions go into the spec as open questions, and it cannot become the agreed version until they are answered.</p>
                )}
              </Section>
              <Section title="Notes for AI">
                <TeamNotes projectId={id} initial={data.teamNotes} canRun={data.canRun} />
              </Section>
            </div>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
