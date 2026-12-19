/**
 * Bluewater Yacht Services (BWY-01): hand-written model outputs for every generation step,
 * replayed by the fake provider so the pipeline is demonstrable without an API key.
 * Fixture for the generation pipeline tests.
 */
import project from "./project.json";
import digests from "./01-digests.json";
import understanding from "./02-understanding.json";
import questions from "./04-questions-round-1.json";
import blueprint from "./05-blueprint.json";
import outline from "./06-outline.json";
import consistency from "./08-consistency.json";
import blind from "./09-blind-reader.json";
import rewrite from "./10-rewrite.json";
import s_acd from "./sections/acd.json";
import s_context_goals from "./sections/context_goals.json";
import s_data_model from "./sections/data_model.json";
import s_executive_summary from "./sections/executive_summary.json";
import s_glossary from "./sections/glossary.json";
import s_integrations from "./sections/integrations.json";
import s_migration from "./sections/migration.json";
import s_milestones from "./sections/milestones.json";
import s_module_QBO from "./sections/module-QBO.json";
import s_module_REM from "./sections/module-REM.json";
import s_module_TECH from "./sections/module-TECH.json";
import s_module_VES from "./sections/module-VES.json";
import s_module_WO from "./sections/module-WO.json";
import s_nfr from "./sections/nfr.json";
import s_risks from "./sections/risks.json";
import s_scope from "./sections/scope.json";
import s_security from "./sections/security.json";
import s_stakeholders from "./sections/stakeholders.json";
import s_system_overview from "./sections/system_overview.json";
import s_testing_acceptance from "./sections/testing_acceptance.json";

export const BLUEWATER_PROJECT_CODE = "BWY-01";
export const BLUEWATER_PROJECT = project;
export const BLUEWATER_DIGESTS = digests as Record<string, unknown>;

export const BLUEWATER_SECTIONS: Record<string, unknown> = {
  "acd": s_acd,
  "context_goals": s_context_goals,
  "data_model": s_data_model,
  "executive_summary": s_executive_summary,
  "glossary": s_glossary,
  "integrations": s_integrations,
  "migration": s_migration,
  "milestones": s_milestones,
  "module:QBO": s_module_QBO,
  "module:REM": s_module_REM,
  "module:TECH": s_module_TECH,
  "module:VES": s_module_VES,
  "module:WO": s_module_WO,
  "nfr": s_nfr,
  "risks": s_risks,
  "scope": s_scope,
  "security": s_security,
  "stakeholders": s_stakeholders,
  "system_overview": s_system_overview,
  "testing_acceptance": s_testing_acceptance,
};

export const BLUEWATER_FIXTURES: Record<string, unknown> = {
  understanding,
  questions,
  blueprint,
  outline,
  consistency,
  rewrite: (rewrite as { output: unknown }).output,
  ...Object.fromEntries(Object.entries(BLUEWATER_SECTIONS).map(([k, v]) => [`section:${k}`, v])),
  ...Object.fromEntries(Object.entries(blind as Record<string, unknown>).filter(([k]) => !k.startsWith("_")).map(([k, v]) => [`blind:${k}`, v])),
};

export const BLUEWATER_REWRITE_REQUEST = (rewrite as { request: { sectionKey: string; instruction: string } }).request;
