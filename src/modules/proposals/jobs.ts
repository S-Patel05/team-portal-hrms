import { z } from "zod";
import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";
import { registerRunKind, type RunKind } from "@/modules/engine/kinds/registry";
import { UserFacingError } from "@/modules/engine/runner";
import { sanitizeModelText } from "@/modules/engine/quarantine";
import { findLegalNames, legalNameNeedles } from "@/modules/org/legal-name";
import { NARRATIVE_DRAFT_JSON_SCHEMA } from "./model";
import { NAMES_JSON_SCHEMA, NAMES_SYSTEM, PROPOSAL_PROMPT_VERSION, draftContextText, draftInstruction, draftSystemFor, fakeDraft, fakeNames, namesContextText, namesInstruction, solutionsByTierKey } from "./ai-context";

/**
 * Module "proposals" background work. Owner: PROPOSALS.
 *
 * The narrative draft (PROP-02) is an ENGINE run kind executed by the worker through the
 * metered provider port (`ctx.ai("generation", …)`: model, effort, budgets and usage from
 * AI settings; the fake provider in dev). Its context is the redacted internal view built by
 * `draftInputFor` — no pricing can reach it — and its output is validated, sanitised and
 * scanned for prices before it is stored as a new narrative version.
 */

const s = (maxLen: number) => z.string().transform((v) => sanitizeModelText(v).slice(0, maxLen));
const draftValidator = z.object({
  summary: s(6000),
  understanding: s(8000),
  solutions: z.array(z.object({ tierKey: z.string().max(20), text: s(8000) })).max(6),
  timeline: s(4000),
  assumptions: z.array(s(600)).max(20),
});

export const proposalDraftKind: RunKind = {
  kind: "proposal_draft",
  label: "Document text draft",
  async execute(stepKey, ctx) {
    if (stepKey !== "draft") throw new Error(`Unknown step ${stepKey}`);
    const proposalId = String(ctx.run.input.proposalId ?? "");
    const { draftInputFor } = await import("./service");
    let view;
    try {
      view = await draftInputFor(proposalId);
    } catch {
      throw new UserFacingError("The proposal could not be loaded. It may have been archived.");
    }
    if (view.tiers.length === 0) throw new UserFacingError("The document has no versions to describe.");
    // BUILD-CONTRACT §9: AI context never carries a staff legal name.
    if (findLegalNames(`${draftContextText(view)}\n${draftInstruction(view)}`, await legalNameNeedles()).length) {
      throw new UserFacingError("The proposal text contains a staff member's legal name. Client-facing material uses work names only.");
    }
    await ctx.note(`Writing the ${view.docKind === "brief" ? "brief" : "proposal"} for ${view.tiers.length} version${view.tiers.length === 1 ? "" : "s"} on ${view.baselineLabel}`);
    const result = await ctx.ai("generation", {
      system: [
        { text: draftSystemFor(view), cache: "1h" },
        { text: draftContextText(view), cache: "5m" },
      ],
      messages: [{ role: "user", content: draftInstruction(view) }],
      jsonSchema: { name: "proposal_draft", schema: NARRATIVE_DRAFT_JSON_SCHEMA as unknown as Record<string, unknown> },
      onText: (d) => ctx.delta(d),
      fake: () => JSON.stringify(fakeDraft(view)),
    });
    if (result.stopReason === "refusal") throw new UserFacingError("The model declined to draft this proposal.");
    if (result.stopReason === "max_tokens") throw new UserFacingError("The draft ran out of room before finishing. Try again, or raise the generation output limit in AI settings.");
    let parsed: unknown;
    try {
      parsed = JSON.parse(result.text);
    } catch {
      throw new UserFacingError("The model returned a malformed draft.");
    }
    const checked = draftValidator.safeParse(parsed);
    if (!checked.success) throw new UserFacingError("The draft did not match the expected structure.");
    const d = checked.data;
    const solutions = solutionsByTierKey(view, d.solutions);
    return {
      draft: { summary: d.summary, understanding: d.understanding, solutions, timeline: d.timeline, assumptions: d.assumptions.filter((a) => a.trim()) },
      model: result.model,
      promptVersion: PROPOSAL_PROMPT_VERSION,
    };
  },
  async onSucceeded(tx, run, outputs) {
    const out = outputs.draft as { draft?: Parameters<typeof import("./service").saveDraftFromRun>[1]["draft"]; model?: string } | null;
    if (!out?.draft) return;
    const { saveDraftFromRun } = await import("./service");
    const saved = await saveDraftFromRun(tx, {
      proposalId: String(run.input.proposalId),
      runId: run.id,
      requestedBy: run.requestedBy,
      model: out.model ?? null,
      draft: out.draft,
    });
    return { versionNo: saved.versionNo, priceFlags: saved.flags };
  },
};

registerRunKind(proposalDraftKind);

const namesValidator = z.object({ versions: z.array(z.object({ key: z.string().max(20), name: s(200), subtitle: s(400) })).max(6) });

/**
 * Outcome-based version names ("Outcome-based (AI-suggested)" preset). Runs in the worker so the provider key is
 * only ever opened here (vault: worker and scripts only), metered under the run. The context is the money-free
 * names view (client, project, each version's scope). An answer that breaks a hard rule (missing, over 40
 * characters, duplicate) is replaced by the engine's deterministic suggestion, never stored as is.
 */
export const proposalNamesKind: RunKind = {
  kind: "proposal_names",
  label: "Version names",
  notifyOnFinish: false,
  async execute(stepKey, ctx) {
    if (stepKey !== "names") throw new Error(`Unknown step ${stepKey}`);
    const proposalId = String(ctx.run.input.proposalId ?? "");
    const { namesInputFor, acceptedAiNames } = await import("./service");
    let view;
    try {
      ({ view } = await namesInputFor(proposalId));
    } catch {
      throw new UserFacingError("The document could not be loaded. It may have been archived.");
    }
    if (view.versions.length < 2) throw new UserFacingError("A single version is named from its scope.");
    if (findLegalNames(`${namesContextText(view)}\n${namesInstruction(view)}`, await legalNameNeedles()).length) {
      throw new UserFacingError("The document contains a staff member's legal name. Client-facing material uses work names only.");
    }
    const result = await ctx.ai("generation", {
      system: [{ text: NAMES_SYSTEM, cache: "1h" }, { text: namesContextText(view) }],
      messages: [{ role: "user", content: namesInstruction(view) }],
      jsonSchema: { name: "version_names", schema: NAMES_JSON_SCHEMA as unknown as Record<string, unknown> },
      maxOutputTokens: 2_000,
      fake: () => JSON.stringify(fakeNames(view)),
    });
    let names = null;
    try {
      const checked = namesValidator.safeParse(JSON.parse(result.text));
      names = checked.success ? acceptedAiNames(view, checked.data) : null;
    } catch {
      names = null;
    }
    return { names: names ?? view.fallback, source: names ? "ai" : "engine", model: result.model };
  },
  async onSucceeded(tx, run, outputs) {
    const out = outputs.names as { names?: { name: string; subtitle: string }[]; source?: string } | null;
    if (!out?.names) return;
    let applied = false;
    if (run.input.apply === true) {
      const { applyNamesFromRun } = await import("./service");
      applied = await applyNamesFromRun(tx, {
        proposalId: String(run.input.proposalId),
        expected: (run.input.expected as { id: string; name: string }[] | undefined) ?? [],
        names: out.names,
      });
    }
    return { names: out.names, source: out.source ?? "engine", applied };
  },
};

registerRunKind(proposalNamesKind);

/** Module "proposals" background jobs + outbox event subscribers (registered by the worker). Owner: PROPOSALS. */
export const jobs: JobDefinition[] = [];
export const subscribers: EventSubscriber[] = [];
