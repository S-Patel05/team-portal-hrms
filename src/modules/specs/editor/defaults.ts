import { newId } from "@/platform/ids";
import type { AtomType } from "./convert";

const reqCommon = () => ({
  reqKey: null,
  title: "",
  priority: "should",
  status: "active",
  classification: null,
  provenance: { kind: "inferred", note: "" },
  traces: [] as string[],
});

/** Starting data for a newly inserted structured block. */
export function defaultData(type: AtomType): Record<string, unknown> {
  switch (type) {
    case "callout":
      return { tone: "note", content: [] };
    case "requirement":
      return { ...reqCommon(), statement: "", rationale: "" };
    case "user_story":
      return { ...reqCommon(), asA: "", iWant: "", soThat: "", acceptanceCriteria: [{ id: newId(), kind: "happy", given: "", when: "", then: "" }] };
    case "nfr":
      return { ...reqCommon(), category: "performance", statement: "", metric: "", threshold: "", condition: "", method: "" };
    case "glossary_term":
      return { term: "", definition: "" };
    case "assumption":
      return { text: "", owner: "", validateBy: "", acknowledged: false };
    case "risk":
      return { text: "", likelihood: "medium", impact: "medium", mitigation: "", owner: "" };
    case "open_question":
      return { text: "", area: "", owner: "", blocking: false, status: "open", answer: "", whyItMatters: "" };
    case "image":
      return { fileId: null, alt: "", caption: "" };
    case "diagram":
      return { kind: "mermaid", source: "flowchart LR\n  A[Start] --> B[Next step]", caption: "" };
    case "pricing_ref":
      return { optionId: "", label: "" };
    case "page_break":
      return {};
  }
}
