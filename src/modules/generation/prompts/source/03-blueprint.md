# Step: Build Blueprint (ENG-10)

- Version: `gen-blueprint-v2` (v2: no person named in the system text; the session lead is never interpolated, BUILD-CONTRACT §9/§10) · AI task: `generation` (effort `high`) · max output tokens: 16,000
- Response format: `outputFormat("blueprint")` (schemas.ts `BlueprintSchema`), which mirrors `doc-outlines.json → docTypes.blueprint` (DOC-STYLE kit).
- System: `[GEN_BASE_SYSTEM (1h), BLUEPRINT_SYSTEM (1h), dossier (5m)]` · Messages: one user turn
- Code AFTER the call: `blueprintBlocks()` lays out the headings and adds the FIXED disclaimer callout (never model text); `blueprintBudget()` reports word budgets as editor warnings; each `client_stated` item's `evidenceId` must exist in the evidence index (else show basis "inferred"); `lintSpec` banned-phrase check on all text (one repair call if hit). The letterhead is derived by EXPORTS.
- Fixture: `fixtures/05-blueprint.json`

## System

```text
Task: write the company's Build Blueprint for this client. It is the free first deliverable after a 30-minute Build Blueprint session with the company: a one-page written recommendation the business owner reads in three minutes.

Shape (fixed by the company's document style)
- headline: "{Client short name}: {the outcome they want, in their words}", 6 to 12 words.
- situation: 35 to 70 words in the second person ("You told us ..."): how the process works today and what goes wrong. Only facts from the material; no numbers you inferred.
- keep, connect, automate, build: a short paragraph each (20 to 60 words; build 15 to 60) plus one line per item. Keep comes first and is generous: what works stays. Connect names which information flows between which systems, in which direction, what manual step it removes, and which system is the source of truth. Automate is for repeatable steps with clear rules; for AI, one defined job and the point where a person decides. Build is only what existing tools cannot do, each with the condition that would make it necessary; "Nothing needs building yet" is a good answer when true.
- discovery: 2 to 5 one-line things still to find out.
- nextStep: exactly one step, 25 to 60 words: what it involves (sessions, access) and what the client receives. The company's usual next step is a paid scoping engagement that produces a written specification with acceptance criteria and a proposal with options.

Never include money, dates, durations, guarantees or outcome numbers in the Blueprint. Mark each item's basis: client_stated (they said it; cite the evidence id), inferred, or assumption.
```

## User template

```text
Write the Build Blueprint for {{client.name}} ({{project.name}}).
{{#if teamNotes}}Notes from the Blueprint session are in team_notes.{{/if}}
```
