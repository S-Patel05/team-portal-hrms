/** Client-safe DTOs for the generation UI (no employee ids beyond display needs, no secrets, no pricing). */
import type { Block } from "@/modules/specs/model/blocks";
import type { BlueprintOutput, OutlineOutput, Understanding } from "./schemas";
import type { ExtendedGateResult, ProjectScore } from "./scoring";
import type { RunEstimate, EstimateVerdict } from "./estimate";
import type { VerificationRow } from "./assemble";
import type { SuggestionChange } from "./merge";
import type { DocDiff } from "@/modules/specs/model/diff";

export interface EvidenceDTO {
  id: string;
  kind: "source_fact" | "answer";
  sourceRef: string;
  title: string;
  locator: string;
  statement: string;
  quote: string;
  clientVoice: boolean;
}

export interface ItemCheckDTO {
  itemId: string;
  total: number;
  verified: number;
  failures: { evidenceId: string; reason: string }[];
}

export interface QuestionDTO {
  id: string;
  ref: string;
  topicKey: string;
  area: string;
  text: string;
  whyItMatters: string;
  blocking: boolean;
  answerFormat: "yes_no" | "choice" | "number" | "short_text" | "list";
  options: string[];
  defaultAssumption: string;
  resolves: string[];
  priorityScore: number;
  round: number;
  origin: "engine" | "manual" | "generation";
  status: "open" | "answered" | "assumed" | "dismissed";
  answer: string;
  answeredByKind: "client" | "team" | null;
  answeredByName: string | null;
  answerChannel: string | null;
  answeredAt: string | null;
  recordedByName: string | null;
  dismissReason: string | null;
  createdAt: string;
}

export interface ModuleDTO {
  code: string;
  name: string;
  classification: "keep" | "connect" | "automate" | "build";
  purpose: string;
  confirmedBy: string;
}

export interface EstimateDTO {
  kind: "elicit" | "blueprint" | "spec" | "review" | "rewrite";
  estimate: RunEstimate;
  verdict: EstimateVerdict;
  perRunCapMicros: number;
  monthLeftMicros: number | null;
  simulated: boolean;
}

export interface RunDTO {
  id: string;
  kind: string;
  title: string;
  status: string;
  progress: number;
  currentStep: string | null;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
  requestedByName: string | null;
  documentId?: string | null;
}

export interface ScorePoint {
  at: string;
  overall: number;
  stage: "understanding" | "spec";
  reason: string;
}

export interface SpecLinkDTO {
  documentId: string;
  title: string;
  docCode: string;
  baselined: boolean;
  generatedAt: string | null;
  editedSinceGeneration: boolean;
  verification: VerificationRow[];
}

export interface ElicitationDTO {
  project: { id: string; name: string; code: string; clientName: string };
  canRun: boolean;
  canManage: boolean;
  sources: { total: number; ready: number; unread: number; processing: number };
  understanding: {
    id: string;
    version: number;
    createdAt: string;
    createdByName: string | null;
    model: string | null;
    promptVersion: string;
    data: Understanding;
    evidence: EvidenceDTO[];
    checks: ItemCheckDTO[];
    digestWarnings: { sourceId: string; title: string; failed: number; total: number }[];
  } | null;
  versions: { version: number; createdAt: string }[];
  questions: QuestionDTO[];
  score: ProjectScore | null;
  history: ScorePoint[];
  modules: ModuleDTO[];
  modulesConfirmedAt: string | null;
  modulesConfirmedByName: string | null;
  teamNotes: string;
  spec: SpecLinkDTO | null;
  outline: OutlineOutput | null;
  runs: RunDTO[];
  activeRun: RunDTO | null;
  estimates: { elicit: EstimateDTO; spec: EstimateDTO | null; blueprint: EstimateDTO | null };
}

export interface FindingDTO {
  id: string;
  origin: "lint" | "consistency" | "blind_reader";
  kind: string;
  severity: "blocking" | "major" | "minor";
  blockIds: string[];
  blockLabels: string[];
  moduleCode: string | null;
  description: string;
  suggestedFix: string;
  questionForClient: string;
  wouldAssume: string;
  personas: string[];
  status: "open" | "resolved" | "dismissed";
  resolutionNote: string | null;
  resolvedByName: string | null;
  outdated: boolean;
  createdAt: string;
}

export interface SectionOption {
  headingId: string;
  number: string;
  text: string;
  level: 1 | 2 | 3;
  module: boolean;
  blocks: number;
  humanEdited: number;
}

export interface SuggestionDTO {
  id: string;
  headingId: string;
  sectionTitle: string;
  instruction: string;
  status: "pending" | "ready" | "accepted" | "rejected" | "stale" | "failed";
  error: string | null;
  runId: string | null;
  requestedByName: string | null;
  decidedByName: string | null;
  createdAt: string;
  decidedAt: string | null;
  verification: VerificationRow[];
  /** Ready suggestions only: what accepting would change, with human-edit protection. */
  changes: SuggestionChange[] | null;
  /** Ready suggestions only: block-aligned diff of the section (current → proposed). */
  diff: DocDiff | null;
  /** The section changed since the suggestion was made. */
  stale: boolean;
}

export interface SpecAssistDTO {
  documentId: string;
  projectId: string;
  title: string;
  canEdit: boolean;
  canRun: boolean;
  lockReason: string | null;
  generated: boolean;
  findings: FindingDTO[];
  lastReview: RunDTO | null;
  activeRun: RunDTO | null;
  sections: SectionOption[];
  suggestions: SuggestionDTO[];
  score: ProjectScore;
  gates: { passed: boolean; failing: number; gates: ExtendedGateResult[] };
  reviewEstimate: EstimateDTO;
  rewriteEstimate: EstimateDTO;
  blocksById: Record<string, Block>;
}

export interface BlueprintVersionDTO {
  id: string;
  version: number;
  origin: "engine" | "edit";
  note: string;
  wordCount: number;
  downgraded: number;
  createdAt: string;
  createdByName: string | null;
  /** The issued version of the project's Blueprint document this version became (export/share), or null for older versions. */
  specVersionId: string | null;
  /** "Baseline 3 · v3" once issued. */
  issuedLabel: string | null;
}

export interface BlueprintDTO {
  project: { id: string; name: string; code: string; clientName: string };
  /** The project's Blueprint document in SPECS (DOC-BP-{CODE}), once the first version is issued. */
  document: { id: string; documentNumber: string; title: string } | null;
  canExport: boolean;
  canShare: boolean;
  canRun: boolean;
  hasUnderstanding: boolean;
  current: (BlueprintVersionDTO & { data: BlueprintOutput; blocks: Block[]; budgetIssues: string[] }) | null;
  versions: BlueprintVersionDTO[];
  activeRun: RunDTO | null;
  estimate: EstimateDTO | null;
}
