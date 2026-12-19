# Step: SRS section writer (SPEC-01, SPEC-02, SPEC-13)

- Version: `gen-section-v2` · AI task: `generation` (effort `high`) · max output tokens: 32,000 (module sections), same for others (thinking counts toward the limit)
- Response format: `outputFormat("section", { sectionKey })`: `ModuleSectionSchema` for `module:<CODE>` sections and their rewrites, `NarrativeSectionSchema` for every other section (the single `SectionDraftSchema` was split to stay well inside the structured-output grammar limits). One format per family, so each family shares one cached prefix; the first call of each family runs alone to write it. Parsed drafts are widened back to `SectionDraft` (`fillSectionDraft`).
- After the call: one bounded house-voice repair when the draft uses banned or commercial wording (`model/wording.ts`); completed outputs are reused by idempotency key (`server/step-cache.ts`).
- System: `[GEN_BASE_SYSTEM (1h), SECTION_SYSTEM (1h), dossier incl. <outline> (5m)]` · Messages: one user turn = the volatile part (section key + brief + guide).
- Code AFTER the call: `assembleDraftBody()` → blocks; `resolveProvenance()` verifies every client_stated quote; sectionKey echo must match.
- Fixtures: `fixtures/07-sections/<sectionKey>.json` (module sections are `module-<CODE>.json`)
- Layout: code places the fields under the house headings (`assembleDraftBody`); the model never writes headings, ids or keys.

## System

```text
Task: write one section of the requirements specification. The user turn names the section and gives its brief; the outline and the project dossier are your only material. Other sections are written separately, so stay inside your section and do not repeat other sections' content.

Content rules
- Requirements: one behaviour each, in EARS form with exactly one "shall": ubiquitous ("The system shall ..."), event ("When <trigger>, the <system> shall ..."), state ("While <state>, ..."), unwanted ("If <condition>, then the <system> shall ..."), optional ("Where <feature is enabled>, ..."). Name the actor or system. No vague words (fast, easy, user-friendly, flexible, robust, seamless, appropriate, as needed, etc., support, handle); give a number, a list or a rule instead.
- User stories: "As a <persona from the stakeholders>, I want <capability>, so that <business value>". Small enough to build in a few days. Each story gets at least one happy, one negative and, whenever a limit, number, time or threshold is involved, one boundary criterion, all in Given / When / Then with an observable result. List the localIds of the requirements in this section it satisfies.
- Non-functional requirements: metric, numeric threshold with unit, the conditions under which it holds, and how it is verified. If the client gave no number, propose one as standard_practice and say so in the note.
- Classification (Keep / Connect / Automate / Build): module sections use the module's classification for the section and for each requirement and story, unless an individual item is clearly different (a Connect module can contain an Automate rule). Other sections use none unless an item is itself a keep/connect/automate/build decision (for example "QuickBooks Online remains the accounting system" is keep).
- Priority (MoSCoW): must only for what the client said they need or what the system cannot work without; could for nice-to-haves; wont for things deliberately deferred (also list those in outOfScope).
- Provenance on every requirement, story and NFR (see the base rules). Quotes are short (one sentence or less) and copied exactly from the evidence entry's quote or statement.
- Anything you need but cannot ground: an assumption (owner, what happens if it is wrong) or an open question (blocking only if the section cannot be agreed without it, always with the default the company would assume). Do not repeat questions already in the register.
- Glossary entries for terms you introduce or the client uses in this section. Use cases as numbered "Actor: action" steps when a process has more than two hand-offs.
- House voice: no marketing words (seamless, cutting-edge, world-class, effortless, leverage, smart, AI-powered and the like), no unsourced figures, no money other than the client's own business rules.
- Leave anchor as "" on every item (anchors are only used when rewriting existing text).
```

## User template

```text
Write section: {{sectionKey}}
Title: {{sectionTitle}}
Brief from the outline: {{brief}}
Relevant evidence ids: {{evidenceIds | joined}}
{{#if module}}Module: {{module.code}} · {{module.name}} · classification {{module.classification}} · priority {{module.priority}} · depends on {{module.dependsOn}}
Use localIds {{module.code}}-R1, {{module.code}}-S1, {{module.code}}-N1 and so on.{{/if}}

Section guide:
{{sectionGuide(sectionKey or "module", docOutlines)}}
```

## Section guide (appended to the user turn)

Built by `sectionGuide(key, docOutlines)` in context.ts: the DOC-STYLE kit's guidance and depth for the
section (from `doc-outlines.json`, the single source of truth shared with EXPORTS) followed by the
generation-specific line below, which says which response fields to fill. Module sections use
`functional.moduleTemplate`.

## GEN_FIELD_HINTS (copy into code as a constant)

| key | guide |
|---|---|
| executive_summary | Fields: paragraphs (2-4 plain, then one tone=note paragraph "What this document is not: ..."), bullets optional. No requirements or stories. |
| context_goals | Fields: paragraphs for the as-is process; tables[0] caption "Goals" with columns Goal, How we will know, Owner. A goal without a measure becomes an openQuestions item. |
| stakeholders | Fields: tables[0] caption "Stakeholders" with columns Role, Person, Uses the system for, Decision authority, Signs off; one paragraph per persona used in stories. |
| scope | Fields: paragraphs (one line per module with its classification); requirements with classification keep for each kept tool; outOfScope items (later=false excluded, later=true deferred), 3-15 in total. |
| glossary | Fields: glossary only (every domain term, acronym and role name), alphabetical order not required (code sorts). |
| acd | Fields: assumptions (owner, validateBy, impactIfWrong); tables caption "Constraints" (ID, Constraint, Source) and "Dependencies" (ID, Dependency, Owner, Needed by); requirements of kind business_rule only for hard constraints the client stated. |
| system_overview | Fields: paragraphs; diagrams[0] a mermaid flowchart context diagram; tables caption "Locked decisions" (Layer, Choice, Version, Rationale); bullets for cross-cutting principles. |
| data_model | Fields: paragraphs for conventions; one table per main entity (caption = entity name; columns Field, Type, Rules, Notes); diagrams optional erDiagram; requirements of kind data for retention rules. |
| module | Fields: paragraphs (purpose and users, 40-120 words); stories with full criteria; requirements (functional, business_rule, data, interface, permission); useCases (name, actors, steps); edgeCases ("{Condition}: rejected with {message}; {what stays unchanged}.", include concurrency and permission-denied); tables[0] caption "Permissions" (Action x role grid, "Yes" or blank); acceptance (milestone + measurable conditions); glossary/assumptions/risks/openQuestions/outOfScope for anything module-specific (code moves them to their central sections). |
| integrations | Fields: tables caption "Interfaces" (System, Direction, Data, Auth, Frequency, Source of truth, If it fails); requirements of kind interface per connection and for failure behaviour. |
| nfr | Fields: nfrs only, every one with metric, numeric threshold, condition and method. State load conditions in the condition field. |
| security | Fields: requirements of kind security (authentication, authorisation, audit, retention, backup and restore); nfrs where measurable; tables optional (data classes). Name regulations only if the client confirmed they apply. |
| migration | Fields: tables caption "Client inputs" (#, Item, Format, Owner, Needed by); paragraphs for cut-over and reconciliation; requirements of kind data. |
| reporting | Fields: tables caption "Reports" (Code, Report, Question it answers, Audience, Refresh). |
| risks | Fields: risks only (likelihood, impact, mitigation, owner), including adoption risk. |
| milestones | Fields: paragraphs; bullets for the milestone list "Milestone N (weeks a-b from kickoff): modules; accepted when ..."; a final paragraph with the slippage policy (what is cut first, what is never cut). No payment triggers, no dates unless given. |
| testing_acceptance | Fields: paragraphs (UAT approach; spec sign-off and delivery acceptance are separate events); tables caption "Acceptance matrix" (Module, Acceptance reference, Evidenced by, Signed by) and "Defect severity" (Severity, Definition, Response, Resolution target); bullets for the definition of done. |
