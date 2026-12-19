import "server-only";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { clients, projects, type ProjectRow } from "@/modules/clients/schema";
import { PROJECT_TYPE_LABELS } from "@/modules/clients/labels";
import { engineSources } from "@/modules/engine/schema";
import { employees } from "@/modules/org/schema";
import { genProjectState, genQuestions, genUnderstandings, type ConfirmedModule, type ProjectStateRow, type QuestionRow, type UnderstandingRow } from "../schema";
import { buildEvidenceIndex, type EvidenceAnswer, type EvidenceEntry, type EvidenceSource } from "../model/quotes";
import type { DossierInput } from "../model/context";
import type { RegisterQuestion } from "../model/scoring";

/**
 * Loads everything a generation step needs for ONE project from the database, by project
 * id taken from the server-side run record (a run can never read another project's data).
 */

export const questionRef = (q: Pick<QuestionRow, "number">) => `Q-${String(q.number).padStart(2, "0")}`;

export interface ProjectBundle {
  project: ProjectRow;
  client: { name: string; industry: string | null };
  sources: { id: string; title: string; kind: string; createdAt: Date; text: string; digest: NonNullable<(typeof engineSources.$inferSelect)["digest"]> | null }[];
  questions: QuestionRow[];
  state: ProjectStateRow | null;
  understanding: UnderstandingRow | null;
}

export async function loadBundle(projectId: string, conn: DbOrTx = db): Promise<ProjectBundle> {
  const [row] = await conn
    .select({ project: projects, clientName: clients.name, industry: clients.industry })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!row) throw new Error(`Project ${projectId} not found`);
  const [sources, questions, [state], [understanding]] = await Promise.all([
    conn
      .select({ id: engineSources.id, title: engineSources.title, kind: engineSources.kind, createdAt: engineSources.createdAt, text: engineSources.extractedText, digest: engineSources.digest })
      .from(engineSources)
      .where(and(eq(engineSources.projectId, projectId), isNull(engineSources.deletedAt)))
      .orderBy(asc(engineSources.createdAt)),
    conn.select().from(genQuestions).where(eq(genQuestions.projectId, projectId)).orderBy(asc(genQuestions.number)),
    conn.select().from(genProjectState).where(eq(genProjectState.projectId, projectId)).limit(1),
    conn.select().from(genUnderstandings).where(eq(genUnderstandings.projectId, projectId)).orderBy(desc(genUnderstandings.version)).limit(1),
  ]);
  const people = await currentWorkNames(
    [...questions.filter((q) => q.answeredByKind === "team").map((q) => q.answeredByEmployeeId), state?.modulesConfirmedBy],
    conn,
  );
  return {
    project: row.project,
    client: { name: row.clientName, industry: row.industry },
    sources: sources.map((s) => ({ ...s, text: s.text ?? "" })),
    questions: questions.map((q) => withCurrentAnswerer(q, people)),
    state: state ? withCurrentConfirmer(state, people) : null,
    understanding: understanding ?? null,
  };
}

/**
 * People names (BUILD-CONTRACT §9): everything a generation step shows or sends to the AI
 * names team members by their CURRENT work name (`employees.display_name`), resolved from
 * the stored employee id, never from a name typed or snapshotted at write time (which could
 * be a legal name, or go stale when a work name is set later).
 */
async function currentWorkNames(ids: (string | null | undefined)[], conn: DbOrTx): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (!list.length) return new Map();
  const rows = await conn.select({ id: employees.id, name: employees.displayName }).from(employees).where(inArray(employees.id, list));
  return new Map(rows.map((r) => [r.id, r.name]));
}

function withCurrentAnswerer(q: QuestionRow, people: ReadonlyMap<string, string>): QuestionRow {
  if (q.answeredByKind !== "team") return q;
  const current = q.answeredByEmployeeId ? people.get(q.answeredByEmployeeId) : undefined;
  // A team answer always names a person on the team by work name, or the team as a whole.
  return { ...q, answeredByName: current ?? (q.answeredByEmployeeId ? "team" : (q.answeredByName ?? "team")) };
}

function withCurrentConfirmer(state: ProjectStateRow, people: ReadonlyMap<string, string>): ProjectStateRow {
  if (!state.confirmedModules.length) return state;
  const who = (state.modulesConfirmedBy && people.get(state.modulesConfirmedBy)) || "The team";
  return { ...state, confirmedModules: state.confirmedModules.map((m) => ({ ...m, confirmedBy: who })) };
}

/** Sources with a digest, in the shape the evidence index needs. */
export function evidenceSources(b: ProjectBundle): EvidenceSource[] {
  return b.sources.filter((s) => s.digest).map((s) => ({ sourceId: s.id, title: s.title, text: s.text, facts: s.digest!.facts }));
}

/** Answered questions as evidence (A###). Ordered by question number, so ids are stable. */
export function evidenceAnswers(b: ProjectBundle): EvidenceAnswer[] {
  return b.questions
    .filter((q) => q.status === "answered" && q.answer.trim())
    .map((q) => ({
      questionId: questionRef(q),
      question: q.text,
      answer: q.answer,
      answeredBy: { kind: q.answeredByKind === "client" ? "client" : "team", name: q.answeredByName ?? "team" },
      channel: q.answerChannel ?? "Recorded in the portal",
    }));
}

export function evidenceIndexOf(b: ProjectBundle): EvidenceEntry[] {
  return buildEvidenceIndex(evidenceSources(b), evidenceAnswers(b));
}

export function registerForScore(qs: readonly QuestionRow[]): RegisterQuestion[] {
  return qs.map((q) => ({ id: q.id, area: q.area, blocking: q.blocking, status: q.status, defaultAssumption: q.defaultAssumption, resolves: q.resolves }));
}

/** Register as the dossier shows it (no internal ids, no employee ids). */
export function registerForDossier(qs: readonly QuestionRow[], filter: "all" | "answered" | "open"): DossierInput["register"] {
  return qs
    .filter((q) => q.status !== "dismissed")
    .filter((q) => (filter === "answered" ? q.status === "answered" : filter === "open" ? q.status === "open" : true))
    .map((q) => ({
      id: questionRef(q),
      area: q.area,
      text: q.text,
      blocking: q.blocking,
      status: q.status,
      answer: q.answer,
      answeredBy: q.status === "answered" ? (q.answeredByKind === "client" ? ("client" as const) : ("team" as const)) : ("" as const),
      defaultAssumption: q.defaultAssumption,
    }));
}

/** Modules for the dossier: the confirmed list, or the understanding's proposal while unconfirmed. */
export function modulesForDossier(b: ProjectBundle): ConfirmedModule[] | null {
  if (b.state?.confirmedModules.length) return b.state.confirmedModules;
  return null;
}

export function dossierInput(b: ProjectBundle, parts: { modules?: boolean; draftModules?: boolean; understanding?: boolean; register?: "all" | "answered" | "open" | null; evidence?: boolean; outline?: boolean }): DossierInput {
  let confirmedModules: DossierInput["confirmedModules"] = null;
  if (parts.modules || parts.draftModules) {
    const confirmed = modulesForDossier(b);
    if (confirmed) confirmedModules = confirmed.map((m) => ({ code: m.code, name: m.name, classification: m.classification, confirmedBy: m.confirmedBy }));
    else if (parts.draftModules && b.understanding)
      confirmedModules = b.understanding.data.modules.map((m) => ({ code: m.code, name: m.name, classification: m.classification, confirmedBy: "not yet confirmed" }));
  }
  return {
    project: { name: b.project.name, code: b.project.code, typeLabel: PROJECT_TYPE_LABELS[b.project.type], deadline: b.project.deadline },
    client: b.client,
    teamNotes: [b.project.summary ?? "", b.state?.teamNotes ?? ""].filter((x) => x.trim()).join("\n\n"),
    confirmedModules,
    understanding: parts.understanding && b.understanding ? b.understanding.data : null,
    register: parts.register ? registerForDossier(b.questions, parts.register) : null,
    evidence: parts.evidence ? evidenceIndexOf(b) : null,
    outline: parts.outline ? (b.state?.outline ?? null) : null,
  };
}
