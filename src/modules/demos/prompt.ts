/**
 * Demo generation prompt (DEMO-01). Ordered stable → volatile for prompt caching: the house
 * rules, the config JSON Schema and the canonical example are one cached system prefix;
 * the brief (redacted spec view) and the tier come last. The model writes ONLY a config
 * JSON object (and, rarely, a small custom-view script) — never HTML, CSS or the engine.
 * Pricing never enters the prompt: the brief is built from the client audience view.
 */
import type { AiMessage, AiSystemPart } from "@/modules/ai/providers/types";
import type { DemoBrief } from "./brief";

export const DEMO_HOUSE_RULES = `You write the configuration for an interactive demo of the client's future product, one tier at a time.
Output exactly one JSON object, in a single \`\`\`json fenced block, that validates against the demo-config schema below. No prose, no HTML, no CSS.
Optional second fenced block (\`\`\`js): JavaScript that registers custom views with KW.view(id, (kw, block) => htmlString). Use it only when no block type fits; escape every value with kw.esc; no network, no storage, no forms, no timers with strings.

Scope and IDs
- Include every module of the brief. The tiers array lists every tier with its id and module ids exactly as given; defaultTier is THIS file's tier. Tier names are the document's version names exactly as given; never rename, shorten or replace them. Modules outside this tier still appear in the nav and show a lock card, so each needs a plain "blurb" saying what it does.
- Always add a "today" home module (dashboard) included in every tier. Forms are separate modules with "nav": false and a "parent".
- Use requirement IDs exactly as given in the brief. Never invent IDs. Every module gets "reqs"; every key block gets "req". List each used ID in "requirements" with title, priority and kind (Keep/Connect/Automate/Build).

Information architecture (Operate mode)
- 2 to 4 nav groups named with plain nouns from the client's operation. Every screen: h1 title, one sentence of description, at most one primary action.
- Dashboard: a stats band (2 to 4 numbers that drive a decision, each with a note saying what it means) → line chart (span 8) + category split hbar (span 4) → recent activity list (span 12). Every number aggregates the same datasets the tables list.
- Module: one main table (search, status filter, sortable columns, one or two row actions with confirm for consequential ones) or a form. Create → appears in the list → act on it → toast → dashboard numbers change.
- Roles: one per persona in the brief (2 to 5), fictional person names, a "home" each, "scope" for row-level rules the spec states.

Copy and data
- The company's operator voice: specific, plain, claim-light. No hype words ("AI-powered", "seamless", "unlock"), no exclamation marks, no emoji, no greetings, no lorem ipsum, no "John Doe"/"Acme".
- Client vocabulary from the glossary. Buttons are verb + object. Anything that would leave the building ends its toast with "Demo only, nothing was sent."
- Data: realistic, fictional people and companies in the client's region, relative dates (@-3d 09:40), money in major units in the brief's currency, 20 to 60 rows per main dataset with hand-written story-critical rows and at least one edge case. Fixed "seed".
- Never include prices, rates, fees, budgets or proposal totals anywhere. Domain amounts (an order total, a bill amount) are fine.

Refuse (regenerate if you notice any): cards of icon + heading + text as page structure, hero-metric template with sparklines, eyebrow text above headings, modals for anything but confirmations, gradient text, glass, colored side borders, emoji icons, signal orange outside the primary action, data that contradicts itself, IDs not in the brief, modules with no IDs.`;

export function demoSystemPrompt(schemaJson: string, exampleConfig: Record<string, unknown>, exampleViews: string): AiSystemPart[] {
  return [
    {
      text: `${DEMO_HOUSE_RULES}\n\n<demo-config-schema>\n${schemaJson}\n</demo-config-schema>\n\n<example-config description="Canonical example for a marine service yard. Match its quality and structure, not its domain.">\n${JSON.stringify(exampleConfig)}\n</example-config>\n\n<example-views>\n${exampleViews}\n</example-views>`,
      cache: "1h",
    },
  ];
}

export interface TierInput {
  key: string;
  name: string;
  moduleIds: string[];
}

export function demoUserMessage(brief: DemoBrief, tiers: TierInput[], tierKey: string): AiMessage {
  const payload = {
    thisTier: tierKey,
    tiers,
    brief: {
      client: brief.client,
      product: brief.product,
      specVersion: brief.specVersion,
      currency: brief.currency,
      locale: brief.locale,
      personas: brief.personas,
      glossary: brief.glossary,
      modules: brief.modules.map((m) => ({ id: m.id, title: m.title, approach: m.classification, description: m.description, requirements: m.requirements })),
    },
  };
  return {
    role: "user",
    content: `Write the demo config for tier "${tierKey}". The brief below is the client copy of the baselined specification (no pricing).\n\n<brief>\n${JSON.stringify(payload)}\n</brief>`,
  };
}

export function retryMessage(problems: string[]): AiMessage {
  return {
    role: "user",
    content: `The config did not pass validation. Fix every problem below and output the complete corrected config again (same format).\n\n${problems
      .slice(0, 40)
      .map((p) => `- ${p}`)
      .join("\n")}`,
  };
}

/** Pull the first ```json block (or a bare object) and an optional ```js block out of a reply. */
export function parseDemoReply(text: string): { config: unknown; views: string; error: string | null } {
  const json = /```json\s*([\s\S]*?)```/i.exec(text)?.[1] ?? (text.trim().startsWith("{") ? text.trim() : null);
  const views = /```(?:javascript|js)[ \t]*\r?\n([\s\S]*?)```/i.exec(text)?.[1]?.trim() ?? "";
  if (!json) return { config: null, views, error: "No ```json block with the config was found." };
  try {
    return { config: JSON.parse(json), views, error: null };
  } catch (e) {
    return { config: null, views, error: `The config is not valid JSON: ${(e as Error).message}` };
  }
}
