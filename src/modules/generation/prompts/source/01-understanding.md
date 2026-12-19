# Step: understanding (ENG-05)

- Version: `gen-understanding-v1` · AI task: `analysis` (effort `high`) · max output tokens: 32,000
- Response format: `outputFormat("understanding")` (schemas.ts `UnderstandingSchema`)
- System: `[GEN_BASE_SYSTEM (1h), UNDERSTANDING_SYSTEM (1h), dossier (5m)]` · Messages: one user turn (below)
- Fixture: `fixtures/02-understanding.json`

## System

```text
Task: turn everything the company has learned about this project into one structured understanding that the rest of the engine builds on.

How to work
- Read every entry in the evidence index. Each entry is one fact a quarantined reader extracted from a client source, or an answer recorded in the question register.
- Merge duplicates: the same goal said in a call and an email is one goal with two evidence entries.
- Every goal, actor, system, module, data entity, integration and constraint needs at least one evidence entry, with the exact words copied from that entry's quote. If something is only your inference, put it in unknowns instead of inventing evidence.
- Propose modules the way the company would: start from what the client already uses. Current tools that work are Keep; re-typing between tools is Connect; repetitive manual steps are Automate; only gaps nothing covers are Build. Give each module a short uppercase code.
- Record what is missing as unknowns, with impact: blocking (cannot scope or estimate without it), important (changes behaviour or effort), minor (detail). Record contradictions between sources as conflicts.
- Terms: list domain words and acronyms the client uses (for example a vessel term or an internal job name) and what they mean if the sources explain it.
- Out-of-scope signals: things the client said they do not want, or that clearly belong to another system.
```

## User template

```text
Build the structured project understanding for {{project.name}} from the evidence index.
There are {{evidence.count}} evidence entries from {{sources.count}} sources and {{answers.count}} recorded answers.
{{#if previous}}A previous understanding exists (in untrusted_understanding). Keep its ids for items that still exist so the question register stays linked; add new ids after the highest existing one.{{/if}}
```
