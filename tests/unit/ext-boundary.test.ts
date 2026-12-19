/**
 * The browser-extension import boundary is itself under test (EXT-10, PROP-04): the extension API
 * (src/modules/ext-api, src/app/api/ext, src/modules/devices) can never import pricing,
 * proposals, payroll, finance, vault, AI or client-document modules, not even the registry entry
 * points other code may use; and the shared contract imports zod only.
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

describe("extension API import boundary", () => {
  it.each([
    ["src/modules/ext-api/handlers/tasks.ts", 'import { getProposalPricing } from "@/modules/pricing/service";', /Pricing is structurally isolated|browser-extension/],
    ["src/modules/ext-api/handlers/tasks.ts", 'import { pricedProposalForManager } from "@/modules/pricing/public";', /Pricing is structurally isolated|browser-extension/],
    ["src/modules/ext-api/handlers/me.ts", 'import { jobs } from "@/modules/pricing/jobs";', /browser-extension/],
    ["src/modules/ext-api/handlers/me.ts", 'import { getProposal } from "@/modules/proposals/service";', /browser-extension/],
    ["src/modules/ext-api/handlers/me.ts", 'import { listMySlips } from "@/modules/payroll/service";', /browser-extension/],
    ["src/modules/ext-api/router.ts", 'import { listExpenses } from "@/modules/finance/service";', /browser-extension/],
    ["src/modules/devices/service.ts", 'import { revealKey } from "@/modules/vault/service";', /browser-extension/],
    ["src/app/api/ext/v1/[...path]/route.ts", 'import { exportDocument } from "@/modules/exports/service";', /browser-extension/],
    ["src/modules/ext-api/handlers/chat.ts", 'import * as ai from "../../ai/client";', /browser-extension/],
  ])("%s may not: %s", async (file, source, message) => {
    expect((await violations(file, source)).join("\n")).toMatch(message);
  });

  it.each([
    ["src/modules/ext-api/handlers/tasks.ts", 'import { listItems } from "@/modules/tasks/service";'],
    ["src/modules/ext-api/handlers/approvals.ts", 'import { getInbox } from "@/modules/approvals-ui/service";'],
    ["src/modules/devices/service.ts", 'import { employees } from "@/modules/org/schema";'],
  ])("%s may: %s", async (file, source) => {
    expect(await violations(file, source)).toEqual([]);
  });

  it("the shared contract imports zod only", async () => {
    expect(await violations("src/contracts/ext.ts", 'import { z } from "zod";')).toEqual([]);
    expect((await violations("src/contracts/ext.ts", 'import { db } from "@/platform/db/client";')).join("\n")).toMatch(/zod only/);
    expect((await violations("src/contracts/ext.ts", 'import { STATUS_META } from "../modules/presence/statuses";')).join("\n")).toMatch(/zod only/);
  });
});
