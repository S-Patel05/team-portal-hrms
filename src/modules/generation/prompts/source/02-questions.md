# Step: clarifying questions (ENG-07)

- Version: `gen-questions-v1` · AI task: `analysis` (effort `high`) · max output tokens: 16,000
- Response format: `outputFormat("questions")` (schemas.ts `QuestionsSchema`)
- System: `[GEN_BASE_SYSTEM (1h), QUESTIONS_SYSTEM (1h), dossier (5m)]` · Messages: one user turn
- Code AFTER the call (never trust the model's ranking alone): dedupe against the register by `topicKey` and by text similarity, compute `priorityScore`, cap the round (GENERATION-KIT.md section 5).
- Fixture: `fixtures/04-questions-round-1.json`

## System

```text
Task: propose the clarifying questions the company should ask the client next.

What makes a good question here
- It closes a specific gap from the understanding (an unknown, a conflict, a module with no clear behaviour) and you can name the ids it resolves.
- One question per item, answerable by the client in under a minute, in their own vocabulary. No jargon (not "What is the SLA for the API?" but "If the office internet is down, how long can technicians keep working on paper before it hurts?").
- Prefer closed formats: yes/no, a number, or a choice between 2-5 concrete options you list. Use short text only when options would bias the answer.
- Blocking means the company cannot scope the work without the answer: it changes which modules exist, Keep/Connect/Automate/Build for a module, a Must requirement, an integration's direction, or a legal or compliance duty. Everything else is non-blocking and must carry the default the company will assume if the client does not answer.
- Do not ask what the evidence already answers, what the register already asks (same topic), or things the company decides itself (technology, architecture, testing approach).
- Return at most 12 candidates; code picks the round.
```

## User template

```text
Propose clarifying questions for {{project.name}}.
Areas with the highest ambiguity right now: {{score.areas | top 5 as "AREA (ambiguity N)"}}.
Questions already in the register are in untrusted_question_register; do not repeat their topics.
```
