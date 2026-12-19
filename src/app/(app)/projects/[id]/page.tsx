import Link from "next/link";
import { ArrowRight, FilePlus2, FileText, ListChecks, Pencil, ScrollText, Sparkles, PartyPopper, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/shell/section";
import { DateTimeText } from "@/components/shell/date-time-text";
import { RouteLine, type RouteStation } from "@/components/shell/route-line";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { getProject, listAssignablePeople } from "@/modules/clients/service";
import { PROJECT_STAGE_PATH, PROJECT_STATUS_HINTS, PROJECT_STATUS_LABELS } from "@/modules/clients/labels";
import { ProjectFormDialog } from "@/modules/clients/components/project-form-dialog";
import { MembersPanel } from "@/modules/clients/components/members-panel";
import { latestIntakeBrief, listSources } from "@/modules/engine/sources";
import { listRuns } from "@/modules/engine/runs";
import { projectMonthSpentMicros } from "@/modules/ai/settings";
import { formatMicros, monthKey } from "@/modules/ai/types";
import { RunList } from "@/modules/engine/components/run-list";
import { StartBriefButton } from "@/modules/engine/components/engine-buttons";
import { ProjectLive } from "@/modules/engine/components/project-live";
import { ProjectHero } from "@/modules/engine/components/project-hero";
import { generationSummary } from "@/modules/generation/service";
import { listProposals } from "@/modules/proposals/service";
import { PROPOSAL_STATUS_LABEL } from "@/modules/proposals/model";
import { SPEC_LIST_KINDS, listDocuments } from "@/modules/specs/service";
import { projectOr404 } from "@/modules/clients/page-guard";

export const metadata = { title: "Project overview" };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A list from the intake brief: a small heading and plain bullet lines (reading text). */
function BriefList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <section className="min-w-0">
      <h3 className="text-label text-ink-2">{title}</h3>
      <ul className="mt-2 space-y-1.5 text-body text-ink">
        {items.map((i, idx) => (
          <li key={idx} className="grid grid-cols-[0.875rem_minmax(0,1fr)] gap-x-2">
            <span aria-hidden className="mt-[0.62em] size-1.5 rounded-full bg-line-strong" />
            <span>{i}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Project overview (SURFACE-GUIDE §13, DIRECTION-V3 §9): the hero says where the work is in one sentence
 * and offers the one next step, with the steps from client files to a proposal drawn as a route line.
 * Below it, the intake brief and recent AI work (7) beside the project's story, its commercial stage
 * and the team (5). Facts already in the project header (client, type, owner, deadline) are not repeated.
 */
export default async function ProjectOverviewPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageActor();
  const { id } = await params;
  const { project, client, members, access } = await projectOr404(id, () => getProject(actor, id));
  const showCost = can(actor, "projects.manage") || can(actor, "ai.manage");
  const canProposals = can(actor, "proposals.read");
  const [sources, runs, brief, spent, people, gen, proposals, specDocs] = await Promise.all([
    listSources(actor, id),
    listRuns(actor, id, { limit: 6 }),
    latestIntakeBrief(actor, id),
    showCost ? projectMonthSpentMicros(id, monthKey()) : Promise.resolve(0),
    access.manage ? listAssignablePeople(actor) : Promise.resolve([]),
    access.contribute ? generationSummary(actor, id).catch(() => null) : Promise.resolve(null),
    canProposals ? listProposals(actor, id).catch(() => []) : Promise.resolve([]),
    // The project's real specification records (written by hand, imported or generated).
    can(actor, "specs.read") ? listDocuments(actor, { projectId: id, kinds: SPEC_LIST_KINDS, limit: 20 }).catch(() => []) : Promise.resolve([]),
  ]);
  const ready = sources.filter((s) => s.status === "ready").length;
  const facts = sources.reduce((n, s) => n + s.factCount, 0);
  const questions = sources.reduce((n, s) => n + s.questionCount, 0);
  const briefRunning = runs.some((r) => r.kind === "intake_brief" && (r.status === "queued" || r.status === "running"));
  const liveRun = runs.find((r) => r.status === "queued" || r.status === "running");
  const inReview = proposals.filter((p) => p.status === "in_review").length;
  const latestProposal = proposals[0];
  const base = `/projects/${id}`;
  const canAct = access.contribute && !actor.readOnly;

  // The work route, worked out from the project's real records: a specification counts when any
  // spec document exists (written by hand or by AI), and a proposal that is out but not accepted
  // keeps the Proposal step current. The hero follows the furthest step actually reached, so a
  // project with an agreed spec is never sent back to "add sources"; earlier steps it went past
  // without show as not needed.
  const agreedSpec = specDocs.find((d) => d.currentBaseline);
  const anySpec = agreedSpec ?? specDocs[0];
  const accepted = proposals.some((p) => p.status === "accepted");
  const done = {
    sources: ready > 0,
    brief: Boolean(brief),
    understanding: Boolean(gen?.hasUnderstanding),
    spec: Boolean(gen?.specDocumentId) || specDocs.length > 0,
    proposal: accepted,
  };
  const order = ["sources", "brief", "understanding", "spec", "proposal"] as const;
  type StepKey = (typeof order)[number];
  const furthest = proposals.length > 0 ? order.indexOf("proposal") : order.reduce((n, k, i) => (done[k] ? i : n), -1);
  const passed = (k: StepKey) => !done[k] && order.indexOf(k) < furthest;
  const firstOpen: StepKey | null = done.proposal ? null : (order.find((k, i) => i >= furthest && !done[k]) ?? null);
  const nowKey: StepKey | null = briefRunning && furthest <= order.indexOf("brief") ? "brief" : firstOpen;
  const stateOf = (k: StepKey): RouteStation["state"] => (k === nowKey ? "now" : done[k] || passed(k) ? "done" : "todo");
  const specWhen = anySpec
    ? agreedSpec?.currentBaseline
      ? `Version ${agreedSpec.currentBaseline.versionNo} agreed with the client`
      : `Draft · version ${anySpec.latestVersionNo}`
    : gen?.specDocumentId
      ? "Written"
      : access.contribute
        ? "Not written yet"
        : "For project members";
  const stations: RouteStation[] = [
    { key: "sources", name: "Sources", when: sources.length ? `${ready} of ${sources.length} read · ${plural(facts, "fact")}` : passed("sources") ? "Not needed" : "None yet", state: stateOf("sources") },
    {
      key: "brief",
      name: "Intake brief",
      when: briefRunning ? "AI is writing it" : brief ? <>Written <DateTimeText value={brief.finishedAt ?? new Date()} timeZone={actor.timezone} format="date" /></> : passed("brief") ? "Not needed" : "Not written yet",
      state: stateOf("brief"),
    },
    {
      key: "understanding",
      name: "Analysis",
      when: gen?.hasUnderstanding ? `${plural(gen.open, "question")} open${gen.openBlocking ? ` · ${gen.openBlocking} blocking` : ""}` : passed("understanding") ? "Not needed" : access.contribute ? "Not started" : "For project members",
      state: stateOf("understanding"),
    },
    { key: "spec", name: "Specification", when: specWhen, state: stateOf("spec") },
    {
      key: "proposal",
      name: "Proposal",
      when: proposals.length ? `${plural(proposals.length, "proposal")}${inReview ? ` · ${inReview} in review` : latestProposal ? ` · ${PROPOSAL_STATUS_LABEL[latestProposal.status].toLowerCase()}` : ""}` : canProposals ? "Not started" : "For managers",
      state: stateOf("proposal"),
    },
  ];

  // One sentence, one support line, one action: the hero follows the "now" step.
  const go = (label: string, href: string, icon: LucideIcon = ArrowRight) => {
    const Icon = icon;
    return (
      <Button asChild size="lg">
        <Link href={href}>
          {label}
          <Icon data-icon="inline-end" aria-hidden />
        </Link>
      </Button>
    );
  };
  const membersDo = "Project members take this step.";
  let hero: { icon: LucideIcon; sentence: string; support: string; action?: React.ReactNode; ai?: boolean };
  if (liveRun) {
    const step = liveRun.currentStep ? liveRun.currentStep.replace(/^./, (c) => c.toLowerCase()) : "working on it";
    hero = {
      icon: Sparkles,
      ai: true,
      sentence: liveRun.status === "queued" ? `AI will start “${liveRun.title}” in a moment.` : `AI is ${step}.`,
      support: `${liveRun.title} · ${liveRun.progress}% done. It keeps going if you leave this page, and you get a notification when it ends.`,
      action: (
        <Button asChild size="lg" variant="tonal">
          <Link href={`${base}/runs/${liveRun.id}`}>
            Watch progress
            <ArrowRight data-icon="inline-end" aria-hidden />
          </Link>
        </Button>
      ),
    };
  } else if (nowKey === "sources") {
    hero = {
      icon: FilePlus2,
      sentence: sources.length ? "AI is still reading the sources." : "Add the client’s first sources to begin.",
      support: canAct ? "Call notes, transcripts, documents and spreadsheets all work. AI turns each one into facts you can trace back." : membersDo,
      action: canAct ? go("Add sources", `${base}/sources`, FilePlus2) : undefined,
    };
  } else if (nowKey === "brief") {
    hero = {
      icon: FileText,
      sentence: `${plural(ready, "source")} ${ready === 1 ? "is" : "are"} read. Next, write the intake brief.`,
      support: canAct ? `The brief is a one-page summary of goals, systems and open questions from ${plural(facts, "fact")}. It takes about a minute.` : membersDo,
      action: canAct ? <StartBriefButton projectId={id} variant="node" size="lg" /> : undefined,
    };
  } else if (nowKey === "understanding") {
    hero = {
      icon: ListChecks,
      sentence: "The brief is ready. Next, let AI analyse the sources.",
      support: access.contribute ? "AI lists what it understood and the questions the client still needs to answer. A person checks every answer." : membersDo,
      action: access.contribute ? go("Start the analysis", `${base}/elicitation`) : undefined,
    };
  } else if (nowKey === "spec") {
    const open = gen?.open ?? 0;
    hero = {
      icon: FileText,
      sentence: open ? `Analysis is done with ${plural(open, "question")} still open. Next, write the spec.` : "Analysis is done. Next, write the specification.",
      support: access.contribute ? "The specification says what we will build, in words the client can agree to." : membersDo,
      action: access.contribute ? go("Write the specification", `${base}/elicitation?tab=spec`) : undefined,
    };
  } else if (nowKey === "proposal" && latestProposal) {
    // Proposals exist but none is accepted yet: the proposal stage is where the work is.
    hero = {
      icon: ScrollText,
      sentence: inReview
        ? `${plural(inReview, "proposal")} ${inReview === 1 ? "is" : "are"} in review.`
        : `The latest proposal is ${PROPOSAL_STATUS_LABEL[latestProposal.status].toLowerCase()}.`,
      support: agreedSpec?.currentBaseline
        ? `It prices version ${agreedSpec.currentBaseline.versionNo} of the specification, which the client agreed. The project is done when the client accepts a proposal.`
        : "The project is done when the client accepts a proposal. New client files can still change the specification.",
      action: canProposals ? go("Open proposals", `${base}/proposals`, ScrollText) : undefined,
    };
  } else if (nowKey === "proposal") {
    hero = {
      icon: ScrollText,
      sentence: agreedSpec?.currentBaseline ? `Version ${agreedSpec.currentBaseline.versionNo} of the specification is agreed. Next, draft a proposal.` : "The specification is written. Next, draft a proposal.",
      support: canProposals ? "A proposal turns the specification into an offer with prices and versions for the client." : "Managers write proposals from here.",
      action: canProposals && canAct ? go("Draft a proposal", `${base}/proposals`, ScrollText) : undefined,
    };
  } else {
    hero = {
      icon: PartyPopper,
      sentence: accepted ? "Every step is done. The client accepted the proposal." : inReview ? `Every step is done. ${plural(inReview, "proposal")} ${inReview === 1 ? "is" : "are"} in review.` : "Every step is done.",
      support: latestProposal ? `The latest proposal is ${PROPOSAL_STATUS_LABEL[latestProposal.status].toLowerCase()}. New client files can still change the specification.` : "New client files can still change the specification.",
      action: canProposals ? (
        <Button asChild size="lg" variant="outline">
          <Link href={`${base}/proposals`}>Open proposals</Link>
        </Button>
      ) : undefined,
    };
  }

  // The commercial stage, as its own small route (on hold and closed sit beside it, in words).
  const stageIdx = PROJECT_STAGE_PATH.indexOf(project.status as (typeof PROJECT_STAGE_PATH)[number]);
  const stageStations: RouteStation[] = PROJECT_STAGE_PATH.map((st, i) => ({
    key: st,
    name: PROJECT_STATUS_LABELS[st],
    when: i === stageIdx ? PROJECT_STATUS_HINTS[st] : undefined,
    state: stageIdx < 0 ? (project.status === "closed" ? "done" : "todo") : i < stageIdx ? "done" : i === stageIdx ? "now" : "todo",
  }));

  return (
    <div className="space-y-6">
      <ProjectLive projectId={id} types={["run.changed", "brief.changed", "sources.changed", "generation.changed"]} />

      <ProjectHero icon={hero.icon} ai={hero.ai} sentence={hero.sentence} support={hero.support} action={hero.action} stations={stations} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="min-w-0 space-y-6">
          <Section
            title="Intake brief"
            description={
              brief ? (
                <>
                  A one-page summary from {plural(sources.length, "source")} · written <DateTimeText value={brief.finishedAt ?? new Date()} timeZone={actor.timezone} format="relative" />
                </>
              ) : (
                "A one-page summary of what the client’s files say, for our team only."
              )
            }
            index={1}
            actions={canAct && sources.length > 0 && !briefRunning && brief ? <StartBriefButton projectId={id} label="Write it again" variant="quiet" size="sm" /> : undefined}
          >
            {brief ? (
              <div className="space-y-6">
                <p className="max-w-[68ch] text-read text-ink">{brief.brief.overview}</p>
                <div className="grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2">
                  <BriefList title="Goals" items={brief.brief.goals} />
                  <BriefList title="People involved" items={brief.brief.stakeholders} />
                  <BriefList title="Systems they use today" items={brief.brief.currentSystems} />
                  <BriefList title="Limits to respect" items={brief.brief.constraints} />
                </div>
                <BriefList title="Questions to ask the client" items={brief.brief.openQuestions} />
                <div className="rounded-[var(--r-tile)] bg-raised p-4">
                  <h3 className="text-label text-ink-2">Suggested next step</h3>
                  <p className="mt-1 max-w-[68ch] text-body text-ink">{brief.brief.suggestedNextStep}</p>
                </div>
                <p className="flex items-center gap-1.5 text-meta text-ink-2">
                  <Sparkles className="size-4 text-ai-ink" aria-hidden />
                  Written by AI for our team, not a quote or a specification ·{" "}
                  <Link href={`${base}/runs/${brief.runId}`} className="font-semibold text-action-ink underline-offset-[0.2em] fine:hover:underline">
                    See how
                  </Link>
                </p>
              </div>
            ) : briefRunning ? (
              <p className="max-w-[60ch] text-body text-ink">
                AI is writing the brief now. You can leave this page; it keeps going and you get a notification when it ends.{" "}
                <Link href={`${base}/runs`} className="font-semibold text-action-ink underline-offset-[0.2em] fine:hover:underline">
                  Watch progress
                </Link>
              </p>
            ) : sources.length === 0 ? (
              <p className="max-w-[60ch] text-body text-ink-2">Nothing to summarise yet. Add the client’s files on the Sources tab first; the brief is written from what they say.</p>
            ) : (
              <p className="max-w-[60ch] text-body text-ink-2">Not written yet. It gathers goals, systems, limits and open questions from every source, each traced back to where it came from.</p>
            )}
          </Section>

          <Section
            title="Recent AI work"
            index={2}
            actions={
              runs.length > 0 ? (
                <Button asChild variant="quiet" size="sm">
                  <Link href={`${base}/runs`}>
                    All AI activity
                    <ArrowRight data-icon="inline-end" aria-hidden />
                  </Link>
                </Button>
              ) : undefined
            }
          >
            {runs.length === 0 ? (
              <p className="max-w-[60ch] text-body text-ink-2">Nothing yet. Reading a file, answering in Ask AI and writing a brief each run in the background and show up here.</p>
            ) : (
              <RunList projectId={id} runs={runs} timeZone={actor.timezone} showCost={showCost} />
            )}
          </Section>
          {questions > 0 && !gen?.hasUnderstanding && (
            <p className="text-meta text-ink-2">
              The client’s files raise {plural(questions, "question")}. The analysis collects them in one list.
            </p>
          )}
        </div>

        <div className="min-w-0 space-y-6">
          <Section
            title="About this project"
            index={3}
            actions={
              access.manage ? (
                <ProjectFormDialog
                  clients={[{ id: client.id, name: client.name }]}
                  people={people}
                  initial={{ id: project.id, name: project.name, type: project.type, status: project.status, deadline: project.deadline, ownerId: project.ownerId, summary: project.summary }}
                  trigger={
                    <Button size="sm" variant="quiet">
                      <Pencil data-icon="inline-start" />
                      Edit project
                    </Button>
                  }
                />
              ) : undefined
            }
          >
            <div className="space-y-5">
              {project.summary ? (
                <p className="text-body whitespace-pre-wrap text-ink">{project.summary}</p>
              ) : (
                <p className="text-body text-ink-2">No summary yet.{access.manage ? " Add one so new people know what this project is about." : ""}</p>
              )}
              <div>
                <h3 className="text-label text-ink-2">Stage</h3>
                {stageIdx < 0 ? (
                  <p className="mt-1 text-body text-ink">
                    {PROJECT_STATUS_LABELS[project.status]}. {PROJECT_STATUS_HINTS[project.status]}
                  </p>
                ) : (
                  <RouteLine stations={stageStations} orientation="vertical" label="Project stage" className="mt-3" />
                )}
              </div>
              {showCost && (
                <p className="flex items-baseline justify-between gap-3 border-t border-line pt-4 text-body text-ink-2">
                  <span>AI cost this month</span>
                  <span className="tabular font-semibold text-ink">{formatMicros(spent)}</span>
                </p>
              )}
            </div>
          </Section>
          <MembersPanel
            projectId={id}
            canManage={access.manage}
            people={people}
            index={4}
            members={members.map((m) => ({ employeeId: m.employeeId, name: m.name, designation: m.designation, photoFileId: m.photoFileId, role: m.role }))}
          />
        </div>
      </div>
    </div>
  );
}
