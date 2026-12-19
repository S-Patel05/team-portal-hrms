/**
 * The ESLint pricing boundary is itself under test (PROP-04): only `src/modules/pricing/**`
 * may import pricing tables, services or the pricing client; registries may import entry
 * points; the proposal pricing route may import pricing components; exports/share may import
 * the public API.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ESLint } from "eslint";

const root = path.resolve(__dirname, "../..");
const eslint = new ESLint({ cwd: root });

async function violations(file: string, source: string): Promise<string[]> {
  const [res] = await eslint.lintText(source, { filePath: path.join(root, file) });
  return res.messages.filter((m) => m.ruleId === "no-restricted-imports").map((m) => m.message);
}

describe("pricing import boundary", () => {
  it.each([
    ["src/modules/proposals/service.ts", 'import { tierPrices } from "@/modules/pricing/schema";'],
    ["src/modules/proposals/service.ts", 'import { getProposalPricing } from "@/modules/pricing/service";'],
    ["src/modules/proposals/service.ts", 'import { pricingDb } from "@/platform/db/pricing-client";'],
    ["src/modules/specs/service.ts", 'import { lineAmount } from "@/modules/pricing/lib/calc";'],
    ["src/modules/engine/kinds/chat-reply.ts", 'import * as p from "../../pricing/service";'],
    ["src/modules/exports/service.ts", 'import { tierPrices } from "@/modules/pricing/schema";'],
    ["src/modules/exports/service.ts", 'import { pricingDb } from "@/platform/db/pricing-client";'],
    ["src/app/(app)/projects/[id]/proposals/[proposalId]/page.tsx", 'import { PricingWorkspace } from "@/modules/pricing/components/pricing-workspace";'],
    ["src/app/(app)/projects/[id]/proposals/[proposalId]/pricing/page.tsx", 'import { getProposalPricing } from "@/modules/pricing/service";'],
    ["src/app/(app)/projects/[id]/proposals/[proposalId]/pricing/page.tsx", 'import { tierPrices } from "@/modules/pricing/schema";'],
    ["src/app/(app)/dashboard/page.tsx", 'import { pricedProposalForManager } from "@/modules/pricing/public";'],
  ])("%s may not: %s", async (file, source) => {
    expect((await violations(file, source)).join("\n")).toMatch(/Pricing is structurally isolated/);
  });

  it.each([
    ["src/modules/widgets-registry.ts", 'import { widgets } from "@/modules/pricing/widgets";'],
    ["src/worker/registry.ts", 'import { jobs } from "@/modules/pricing/jobs";'],
    ["src/modules/pricing/components/x.tsx", 'import { tierPrices } from "../schema";'],
    ["src/app/(app)/projects/[id]/proposals/[proposalId]/pricing/page.tsx", 'import { PricingWorkspace } from "@/modules/pricing/components/pricing-workspace";'],
    ["src/modules/exports/service.ts", 'import { pricedProposalForClient } from "@/modules/pricing/public";'],
  ])("%s may: %s", async (file, source) => {
    expect(await violations(file, source)).toEqual([]);
  });
});
