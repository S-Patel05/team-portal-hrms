# Project dossier (rendered by code; `system[2]`, `cache: "5m"`)

The dossier is the per-project context shared by every call in a run. It is rendered by
`renderDossier()` (see GENERATION-KIT.md section 6) and must be **byte-stable** for the same
inputs: JSON with stable key order, arrays sorted by id, no timestamps, no run ids, no
"generated at". Every tag whose content derives from client material starts with
`untrusted_` and its content is passed through `escapeDelimiters()` (engine/quarantine.ts).

Which parts each step gets:

| Step | project | confirmed_modules | untrusted_understanding | untrusted_question_register | untrusted_evidence_index | outline |
|---|---|---|---|---|---|---|
| understanding | yes | no | no | answered only | yes | no |
| questions | yes | no | yes | all | no (ids only via understanding) | no |
| blueprint | yes | yes (draft) | yes | answered | yes | no |
| outline | yes | yes | yes | all | yes | no |
| section (all N) | yes | yes | yes | all | yes | yes |
| rewrite | yes | yes | yes | all | yes | yes |
| consistency | yes | yes | no | open only | no | no (gets the spec text) |
| blind reader | **no** | no | **no** | **no** | **no** | no (gets the spec excerpt only) |

## Template

```text
<project>
Name: {{project.name}} ({{project.code}})
Client: {{client.name}} · {{client.industry}}
Engagement type: {{project.typeLabel}}
Deadline: {{project.deadline | "not set"}}
</project>

<confirmed_modules>
{{JSON: [{code, name, classification, confirmedBy}] sorted by code}}
</confirmed_modules>

<team_notes>
{{project.summary and team notes, trusted, may be empty}}
</team_notes>

<untrusted_understanding>
{{JSON of the latest Understanding (schemas.ts UnderstandingSchema), keys in schema order}}
</untrusted_understanding>

<untrusted_question_register>
{{JSON: [{id, area, text, blocking, status, answer, answeredBy: "client"|"team", defaultAssumption}] sorted by id}}
</untrusted_question_register>

<untrusted_evidence_index>
{{renderEvidenceIndex(buildEvidenceIndex(sources, answers)) from quotes.ts}}
</untrusted_evidence_index>

<outline>
{{JSON of the OutlineOutput, only for section/rewrite calls}}
</outline>
```
