import "server-only";
import { loadRegion } from "@/modules/settings/region";
/**
 * Demo generation job (worker). DEMO-01/02.
 *
 *  redacted spec view (client audience) + tier scope set
 *    → engine "demo" task (metered, budgeted; FakeProvider returns the deterministic fixture)
 *    → parse config (+ optional custom views) → schema + referential + spec-ID checks
 *      (one retry with the error list)
 *    → server stamps meta → assemble into the portal skeleton
 *    → headless validation in a sandboxed cross-origin iframe with every request blocked
 *      (one retry with the report) → store HTML + sha256 + report, immutable.
 */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { loadActorForEmployee } from "@/platform/authz/load-actor";
import { logger } from "@/platform/logger";
import { notify } from "@/platform/notifications";
import { callAi } from "@/modules/ai/client";
import type { AiMessage } from "@/modules/ai/providers/types";
import { loadExportSource } from "@/modules/exports/source";
import { pricingNeedlesFor } from "@/modules/exports/commercial";
import { findLegalNames, legalNameNeedles } from "@/modules/org/legal-name";
import { withoutFrameSections } from "@/modules/exports/frame";
import { DEFAULT_DOCUMENT_TIME_ZONE } from "@/modules/exports/dates";
import { localDate } from "@/platform/time";
import { demos } from "./schema";
import { buildBrief } from "./brief";
import { buildFixtureConfig } from "./fixture";
import { assembleDemo, loadDemoKit } from "./kit";
import { demoSystemPrompt, demoUserMessage, parseDemoReply, retryMessage } from "./prompt";
import { demoTierId, refChecks, tierNameProblem, unknownSpecIds } from "./refs";
import { DEMO_PRICING_PROBLEM, validateConfigSchema, validateDemo } from "./validate";
import { GENERIC_BLOCKED_MESSAGE, reportPricingBlock } from "@/modules/exports/canary-guard";
import { can } from "@/platform/authz";
import type { DemoValidationReport } from "./report";
import type { DemoConfig } from "./config";
import { loadCompanySettings } from "@/modules/settings/service";

const MAX_ATTEMPTS = 2;

export async function generateDemo(demoId: string): Promise<void> {
  const [row] = await db.select().from(demos).where(eq(demos.id, demoId)).limit(1);
  if (!row || row.finishedAt) return;
  await db.update(demos).set({ status: "generating", startedAt: new Date() }).where(eq(demos.id, demoId));

  const fail = async (message: string, extra: Partial<typeof demos.$inferInsert> = {}) => {
    await db
      .update(demos)
      .set({ status: "failed", error: message.slice(0, 1000), finishedAt: new Date(), ...extra })
      .where(and(eq(demos.id, demoId)));
    await notify({
      to: [row.requestedBy],
      type: "demos.failed",
      title: `Demo failed: ${row.tierName} (${row.versionLabel})`,
      body: message.slice(0, 200),
      href: `/projects/${row.projectId}/exports`,
      entity: { type: "demo", id: row.id },
    }).catch(() => undefined);
  };

  const actor = await loadActorForEmployee(row.requestedBy, { userId: null, sessionId: null });
  if (!actor || !actor.permissions.has("exports.create")) return fail("The person who requested this demo no longer has access.");

  try {
    const source = await loadExportSource(actor, row.documentId, row.versionId, "client");
    if (source.meta.contentHash !== row.specContentHash) throw new Error("The spec version changed since the demo was requested.");
    const view = withoutFrameSections(source.view);
    const brief = buildBrief({
      blocks: view.blocks,
      client: source.meta.clientName,
      project: source.meta.projectName,
      documentTitle: source.meta.title,
      specVersion: source.meta.versionLabel,
      contentHash: source.meta.contentHash,
      defaultCurrency: (await loadRegion()).baseCurrency,
    });
    const idByBlock = new Map(brief.modules.map((m) => [m.blockId, m.id]));
    // Tier ids are normalised to the demo-config id pattern once, here; names are the client-facing option names.
    const tiers = row.scope.allTiers.map((t) => ({ key: demoTierId(t.key), name: t.name.trim(), moduleIds: t.moduleIds.map((b) => idByBlock.get(b)).filter((x): x is string => Boolean(x)) }));
    const thisTier = demoTierId(row.tierKey);
    if (!tiers.some((t) => t.key === thisTier)) throw new Error("The tier is not part of the scope set.");
    const nameProblem = tiers.map((t) => tierNameProblem(t.name)).find(Boolean);
    if (nameProblem) throw new Error(`Rename the option before generating its demo: ${nameProblem}.`);
    const nameById = new Map(tiers.map((t) => [t.key, t.name]));
    const specKeys = new Set(brief.allKeys);
    const kit = await loadDemoKit();
    const canaries = await pricingNeedlesFor({ documentId: row.documentId, versionId: row.versionId });
    const legalNames = await legalNameNeedles();

    const system = demoSystemPrompt(JSON.stringify(kit.schema), kit.exampleConfig, kit.exampleViews);
    const messages: AiMessage[] = [demoUserMessage(brief, tiers, thisTier)];
    // BUILD-CONTRACT §9: AI context never carries a staff legal name.
    if (findLegalNames(`${JSON.stringify(system)}\n${JSON.stringify(messages)}`, legalNames).length) {
      return fail("The demo brief contains a staff member's legal name. Client-facing material uses work names only; fix the document text and try again.");
    }
    const fixture = () => "```json\n" + JSON.stringify(buildFixtureConfig({ brief, tiers, tierKey: thisTier }), null, 1) + "\n```";

    let costMicros = 0;
    let provider: string | null = null;
    let model: string | null = null;
    let lastProblems: string[] = [];
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      await db.update(demos).set({ attempts: attempt, status: "generating" }).where(eq(demos.id, demoId));
      const result = await callAi({ taskKey: "demo", projectId: row.projectId, employeeId: row.requestedBy, stepKey: `demo:${row.id}:${attempt}` }, { system, messages, fake: fixture, maxOutputTokens: 32_000 });
      costMicros += result.costMicros;
      provider = result.provider;
      model = result.model;
      if (result.stopReason === "refusal") throw new Error("The model declined to write this demo.");
      const parsed = parseDemoReply(result.text);
      const problems: string[] = [];
      if (parsed.error || !parsed.config) problems.push(parsed.error ?? "No config.");
      let cfg = parsed.config as DemoConfig | null;
      if (cfg) {
        problems.push(...validateConfigSchema(kit.schema, cfg));
        const warnings: string[] = [];
        const viewIds = [...parsed.views.matchAll(/KW\.view\(\s*['"]([\w-]+)['"]/g)].map((m) => m[1]);
        problems.push(...refChecks(cfg, viewIds, warnings));
        const unknown = unknownSpecIds(cfg, specKeys);
        if (unknown.length) problems.push(`requirement IDs not in the specification: ${unknown.join(", ")}`);
      }
      if (problems.length || !cfg) {
        lastProblems = problems;
        messages.push({ role: "assistant", content: result.text }, retryMessage(problems));
        continue;
      }
      // The server, never the model, stamps provenance (DEMO-03), the house defaults and the client-facing
      // tier names: each tier shows the version name exactly as the manager set it (no word is forced or refused).
      // One version (a single-version brief or proposal) has nothing to switch between: a static plan chip.
      cfg = {
        ...cfg,
        ...(cfg.tiers.length < 2 ? { tierPreview: false } : {}),
        tiers: cfg.tiers.map((t) => ({ ...t, name: nameById.get(t.id) ?? t.name })),
        meta: {
          projectKey: source.meta.projectCode,
          demoId: row.id,
          specVersion: source.meta.versionLabel.slice(0, 60),
          scopeSetId: row.tierKey,
          tier: cfg.defaultTier,
          generatedAt: localDate(new Date(), DEFAULT_DOCUMENT_TIME_ZONE),
          contentHash: source.meta.contentHash,
        },
        brand: { ...cfg.brand, builtBy: (await loadCompanySettings()).name },
      };
      await db.update(demos).set({ status: "validating" }).where(eq(demos.id, demoId));
      const html = assembleDemo({ skeletonHtml: kit.skeleton, config: cfg, viewsJs: parsed.views, fontsCss: kit.fontsCss });
      const report = await validateDemo(html, { canaries });
      if (findLegalNames(html, legalNames).length) {
        report.ok = false;
        report.static.push("a staff member's legal name appears in the demo data; use fictional people only");
      }
      if (!report.ok) {
        lastProblems = [...report.static, ...report.schema, ...report.refs, ...report.network.map((u) => `network request: ${u}`), ...report.console, ...report.axe];
        if (attempt < MAX_ATTEMPTS) {
          messages.push({ role: "assistant", content: result.text }, retryMessage(lastProblems));
          continue;
        }
        if (lastProblems.includes(DEMO_PRICING_PROBLEM)) {
          // Only pricing.view holders learn that the reason is pricing (the answer would confirm a guessed price).
          await reportPricingBlock(actor, {
            channel: "demo",
            documentId: row.documentId,
            projectId: row.projectId,
            documentNumber: source.meta.documentNumber,
            versionLabel: row.versionLabel,
            entity: { type: "demo", id: row.id },
            hits: 1,
          });
          if (!can(actor, "pricing.view")) {
            const generic = (list: string[]) => list.map((x) => (x === DEMO_PRICING_PROBLEM ? GENERIC_BLOCKED_MESSAGE : x));
            const safeReport: DemoValidationReport = { ...report, static: generic(report.static) };
            return fail(`The demo failed validation: ${generic(lastProblems).slice(0, 3).join("; ")}`, { validation: safeReport, config: cfg, provider, model, costMicros });
          }
        }
        return fail(`The demo failed validation: ${lastProblems.slice(0, 3).join("; ")}`, { validation: report, config: cfg, provider, model, costMicros });
      }
      await db
        .update(demos)
        .set({
          status: "ready",
          config: cfg,
          html,
          htmlSha256: createHash("sha256").update(html).digest("hex"),
          sizeBytes: Buffer.byteLength(html),
          validation: report,
          provider,
          model,
          costMicros,
          finishedAt: new Date(),
        })
        .where(eq(demos.id, demoId));
      await audit(actor, "demo.generated", { type: "demo", id: row.id }, { tier: row.tierKey, versionId: row.versionId, screens: report.screens, attempts: attempt });
      await notify({
        to: [row.requestedBy],
        type: "demos.ready",
        title: `Demo ready: ${row.tierName} (${row.versionLabel})`,
        href: `/projects/${row.projectId}/exports/demos/${row.id}`,
        entity: { type: "demo", id: row.id },
      }).catch(() => undefined);
      return;
    }
    return fail(`The engine could not produce a valid demo: ${lastProblems.slice(0, 3).join("; ")}`, { provider, model, costMicros });
  } catch (err) {
    logger.error({ err, demoId }, "demo generation failed");
    return fail(err instanceof Error ? err.message : "Demo generation failed.");
  }
}
