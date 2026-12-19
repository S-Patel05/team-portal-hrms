# Step: section rewrite as suggestion (SPEC-05)

- Version: `gen-rewrite-v1` · AI task: `generation` (effort `high`) · max output tokens: 32,000
- Response format: `outputFormat("rewrite")`, which is the same `SectionDraftSchema` as the section writer (shared grammar cache and, when run inside a generation session, a shared prompt prefix).
- System: `[GEN_BASE_SYSTEM (1h), SECTION_SYSTEM (1h), dossier incl. outline (5m)]` (identical to the section writer) · Messages: one user turn (below). The rewrite-specific rules are in the USER turn so the cached system prefix stays identical to the section writer's.
- Code AFTER the call: `buildRewriteSuggestion()` → stored suggestion; the UI shows `diffBlocks(current, proposedFullBody)` (specs/model/diff.ts); accept calls `applyRewriteSuggestion()` (stale check) then SPECS `prepareBody` + draft save. Never written without an explicit accept.
- Fixture: `fixtures/10-rewrite.json` (request + model output)

## User template

```text
Rewrite section: {{sectionKey}} ("{{sectionTitle}}")

Instruction from {{actor.name}} (team, trusted):
<team_instruction>
{{instruction}}
</team_instruction>

The section as it stands, one block per line with its anchor:
<current_section>
{{renderWithAnchors(sectionBlocks).text}}
</current_section>

Rewrite rules
- Return the WHOLE section as it should read after the change, in the same response format as a first draft.
- For every item that corresponds to an existing block, set anchor to that block's anchor (for example "B004") even if you changed its wording; set "" only for genuinely new items. Items you leave out are treated as removed; keyed requirements you leave out are marked withdrawn, not deleted, so only leave one out when the instruction requires it.
- Change only what the instruction asks for, plus what it makes necessary (for example new acceptance criteria for a changed rule). Keep the wording of untouched items exactly as it is.
- Keep provenance honest: an item you change keeps client_stated only if the client's words still support it; otherwise use inferred or assumption.
- If the instruction asks for something that conflicts with the client's evidence, do what it asks and add an open question that names the conflict.
```
