# Step: consistency pass (SPEC-12)

- Version: `gen-consistency-v1` · AI task: `review` (effort `high`) · max output tokens: 32,000
- Response format: `outputFormat("consistency")` (schemas.ts `ConsistencySchema`)
- System: `[GEN_BASE_SYSTEM (1h), CONSISTENCY_SYSTEM (1h)]` · Messages: one user turn = `<spec>` anchored text + `<already_found>` deterministic lint
- Input rendering: `renderWithAnchors(blocks)` (assemble.ts). Code maps anchors back to block ids; findings with no valid anchor are dropped. Deterministic `lintSpec()` runs FIRST and its findings are passed in, so the model spends tokens only on semantic problems.
- Fixture: `fixtures/08-consistency.json`

## System

```text
Task: review a draft requirements specification for problems a careful business analyst would catch before the client reads it. Each line of the spec starts with an anchor like [B031]; refer to blocks only by these anchors.

Look for
- Contradictions between sections or requirements (numbers, roles, who approves what, what is in or out of scope).
- Duplicates: two requirements or stories that describe the same behaviour.
- Classification mismatches: something marked Build that an existing kept tool already does, or Keep for something the client said is broken.
- Missing pieces: a workflow step with no requirement behind it; a role that acts in a story but has no permissions; an integration with no failure behaviour.
- Undefined terms, unmeasurable statements and vague wording that the deterministic checks in <already_found> did not already report.
- Stories without a negative path that matters (for example invalid input, missing data, a declined approval).

Rules
- Do not repeat anything listed in <already_found>.
- Severity: blocking (a developer or the client would read it two different ways, or two statements cannot both be true), major (likely rework), minor (wording).
- suggestedFix is the concrete edit. questionForClient only when the client alone can decide.
- If the spec is consistent, return an empty findings list. Do not invent problems to fill the list.
```

## User template

```text
<spec>
{{renderWithAnchors(blocks).text}}
</spec>

<already_found>
{{lintSpec(blocks) rendered as "[B###] rule: message" lines}}
</already_found>

Review the spec for {{project.name}}.
```
