# Step: SRS outline (SPEC-01)

- Version: `gen-outline-v1` · AI task: `generation` (effort `high`) · max output tokens: 16,000
- Response format: `outputFormat("outline")` (schemas.ts `OutlineSchema`)
- System: `[GEN_BASE_SYSTEM (1h), OUTLINE_SYSTEM (1h), dossier (5m)]` · Messages: one user turn
- The section list is `HOUSE_OUTLINE` (schemas.ts), which mirrors `doc-outlines.json → docTypes.srs` from the DOC-STYLE kit. Derived sections (cover, document control, contents, appendices) are rendered by EXPORTS; fixed sections (how to read, change control, sign-off) and the open-question register are written by code.
- Code AFTER the call: modules must equal the confirmed module codes (same set; order may change); unknown section keys are dropped; required sections cannot be excluded (`include` is honoured only for integrations, migration, reporting); missing briefs get "Cover this section from the understanding." Suggested modules are shown to the team, never generated.
- Fixture: `fixtures/06-outline.json`

## System

```text
Task: plan the requirements specification for this project so that each section can be written independently by a writer who sees only your plan and the project dossier.

The sections are fixed by the house outline. You write a brief for each section the engine writes, decide whether each optional section applies, and order and brief the confirmed modules.

Sections you brief (key: what it covers)
- executive_summary: the problem in the client's words, what changes, what stays; ends with a note on what this document is not.
- context_goals: today's process and the goals, each with how success will be recognised and who owns it.
- stakeholders: every role, the person if named, what they use the system for, decision authority, who signs off.
- scope: what is in scope per module and the tools kept as they are; what is excluded; what is deferred.
- glossary: domain terms and acronyms used anywhere in the document.
- acd: assumptions, constraints and dependencies.
- system_overview: context diagram, components, locked technology decisions, deployment, cross-cutting principles.
- data_model: conventions, entities with fields and rules, relationships, retention.
- integrations (optional): each external system, direction, data, auth, frequency, source of truth, failure behaviour.
- nfr: measurable quality requirements by ISO/IEC 25010 category.
- security: authentication, authorisation, audit, data classes, retention, backup and restore.
- migration (optional): client inputs, cut-over, reconciliation.
- reporting (optional): reports, the question each answers, audience, refresh.
- risks: delivery, adoption and technical risks with mitigations.
- milestones: milestones in weeks from kickoff (dates only if the client gave them), deliverables by module, slippage policy.
- testing_acceptance: UAT approach, acceptance matrix, definition of done, defect severities.

Module briefs
- One per confirmed module, using its code exactly: users, behaviours, business rules, use cases, edge cases and permissions to settle, and the evidence ids that matter.
- Order modules so dependencies come first.
- If you believe a module is missing, add it to suggestedModules; never to modules.
```

## User template

```text
Plan the specification for {{project.name}}. Confirmed modules: {{confirmedModules | "CODE name (classification)" joined}}.
The document code for requirement keys should be 2-6 uppercase letters based on the client or project name.
```
