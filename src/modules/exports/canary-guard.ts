import "server-only";

/**
 * What a PROP-04 pricing-canary block tells whom (exports, share links, demos).
 *
 * The canary proves that no pricing-store amount appears in a copy that must not carry prices. Its answer is
 * itself a signal: "blocked by the pricing check" confirms that a value typed into the document IS a stored
 * price. Someone who may edit documents and request copies but may not see prices (Admin by default) could
 * otherwise type candidate amounts into a draft and bisect the real tier totals, add-on prices and rates in a
 * few exports. So, for an actor WITHOUT `pricing.view`:
 *
 *  - the block is reported with a generic message that says nothing about pricing or about how many values
 *    were checked (`GENERIC_BLOCKED_MESSAGE`);
 *  - the event is audited (sensitive) and every `pricing.view` holder is notified to review the document;
 *  - after `CANARY_BLOCK_LIMIT` blocks on one document within `CANARY_BLOCK_WINDOW_HOURS`, further copies of
 *    that document (exports, share links, demos) are refused for that actor until the window passes.
 *
 * `pricing.view` holders already see every price, so they get the specific message. Neither message ever
 * carries a value.
 */
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { auditLog } from "@/platform/audit/schema";
import { can } from "@/platform/authz";
import type { Actor } from "@/platform/authz/actor";
import { DomainError } from "@/platform/errors";
import { logger } from "@/platform/logger";
import { notify } from "@/platform/notifications";
import { employeesWithPermission } from "@/platform/approvals/resolvers";

export type CanaryChannel = "export" | "share" | "demo";

/** Audit actions of a pricing-canary block, per channel (`meta.kind` is "pricing", `meta.documentId` is set). */
export const CANARY_BLOCK_ACTIONS: Record<CanaryChannel, string> = {
  export: "export.canary_blocked",
  share: "share.canary_blocked",
  demo: "demo.canary_blocked",
};

export const CANARY_BLOCK_LIMIT = 3;
export const CANARY_BLOCK_WINDOW_HOURS = 24;

/** Shown to people without pricing.view: no word about pricing, no count. */
export const GENERIC_BLOCKED_MESSAGE = "This copy could not be produced. A manager has been asked to review the document.";

/** Shown to pricing.view holders (they can see every price anyway). */
export const PRICING_BLOCKED_MESSAGE =
  "Blocked by the pricing check: this copy must not contain pricing, but pricing values were found in it. Remove prices typed into the document text and try again.";

export const CANARY_PAUSED_MESSAGE =
  "Copies of this document are paused for you for now, because earlier copies were held for a manager's review. Ask a manager to check the document text.";

/** The message an actor may see when a copy is blocked by the pricing canary. */
export function pricingBlockedMessage(actor: Actor): string {
  return can(actor, "pricing.view") ? PRICING_BLOCKED_MESSAGE : GENERIC_BLOCKED_MESSAGE;
}

export interface PricingBlockReport {
  channel: CanaryChannel;
  documentId: string;
  projectId: string;
  documentNumber: string;
  versionLabel: string;
  /** The audited entity (artifact, document or demo). */
  entity: { type: string; id: string };
  /** Number of values found. Audited only; never shown to the requester. */
  hits: number;
}

/**
 * Record a pricing-canary block: a sensitive audit row (the throttle counts these) and, when the requester
 * cannot see prices, a notification to every pricing.view holder. Values never leave this function's callers.
 */
export async function reportPricingBlock(actor: Actor, r: PricingBlockReport): Promise<void> {
  await audit(
    actor,
    CANARY_BLOCK_ACTIONS[r.channel],
    r.entity,
    { documentId: r.documentId, hits: r.hits, kind: "pricing", channel: r.channel },
    { outcome: "failure", sensitive: true },
  ).catch((err) => logger.error({ err }, "canary block audit failed"));
  if (can(actor, "pricing.view")) return;
  const reviewers = (await employeesWithPermission("pricing.view").catch(() => [] as string[])).filter((id) => id !== actor.employeeId);
  if (!reviewers.length) return;
  const what = r.channel === "share" ? "share link" : r.channel === "demo" ? "demo" : "export";
  await notify({
    to: reviewers,
    type: "exports.canary_review",
    title: `Pricing check held a ${what} of ${r.documentNumber} ${r.versionLabel}`,
    body: `${actor.name} asked for a copy without pricing, and the pricing check found stored prices in it. Review the document text before anyone retries.`,
    href: `/projects/${r.projectId}/exports`,
    entity: r.entity,
  }).catch((err) => logger.warn({ err }, "canary review notify failed"));
}

/** Pricing-canary blocks of this actor on this document within the window (all channels). */
export async function recentPricingBlocks(actor: Pick<Actor, "employeeId">, documentId: string): Promise<number> {
  const since = new Date(Date.now() - CANARY_BLOCK_WINDOW_HOURS * 3_600_000);
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.actorEmployeeId, actor.employeeId),
        inArray(auditLog.action, Object.values(CANARY_BLOCK_ACTIONS)),
        gt(auditLog.occurredAt, since),
        sql`${auditLog.meta}->>'documentId' = ${documentId}`,
        sql`coalesce(${auditLog.meta}->>'kind', 'pricing') = 'pricing'`,
      ),
    );
  return r?.n ?? 0;
}

/**
 * Refuse a new copy of `documentId` for an actor without pricing.view who already hit the canary
 * `CANARY_BLOCK_LIMIT` times on it within the window. pricing.view holders are never throttled.
 */
export async function assertCanaryNotThrottled(actor: Actor, documentId: string): Promise<void> {
  if (can(actor, "pricing.view")) return;
  if ((await recentPricingBlocks(actor, documentId)) >= CANARY_BLOCK_LIMIT) {
    await audit(actor, "export.canary_throttled", { type: "spec_document", id: documentId }, { documentId }, { outcome: "denied", sensitive: true }).catch(() => undefined);
    throw new DomainError(CANARY_PAUSED_MESSAGE);
  }
}

/** Export checks as stored: never how many priced values exist (that count is itself pricing information). */
export function canaryCheckLabel(priced: boolean): string {
  return priced ? "not applicable (priced audience)" : "passed";
}
