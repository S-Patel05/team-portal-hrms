import "server-only";

/**
 * Public side of share links (DOC-05). No session: the bearer token is the credential.
 *
 * - Every lookup hashes the token, compares in constant time, and answers invalid, expired
 *   and revoked links with the same generic "unavailable" result (no oracle).
 * - Endpoints are rate-limited per peppered IP hash; every access is appended to
 *   `share_views`.
 * - The page renders ONLY the frozen snapshot of the pinned version.
 * - An acknowledgement records name, title, email, timestamp, the exact content hash and the
 *   statement wording, optionally verified with a one-time email code. It is an
 *   acknowledgement log, not an e-signature.
 */
import { and, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { addMinutes } from "date-fns";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { emailSettings } from "@/platform/env";
import { logger } from "@/platform/logger";
import { notify } from "@/platform/notifications";
import { sendEmail } from "@/platform/notifications/email";
import { getRequestMeta } from "@/platform/http/request-meta";
import { specBaselines, specDocuments } from "@/modules/specs/schema";
import { projects } from "@/modules/clients/schema";
import { exportArtifacts } from "@/modules/exports/schema";
import { demos } from "@/modules/demos/schema";
import { files } from "@/platform/storage/schema";
import { specImagesOfProject } from "@/modules/specs/server/images";
import { storageDriver } from "@/platform/storage/drivers";
import { shareAcknowledgements, shareEmailCodes, shareLinks, shareViews, type ShareLinkRow } from "./schema";
import { ACK_STATEMENT_VERSION, acknowledgementStatement, type ShareSnapshot } from "./snapshot";
import { hashEmailCode, hashIp, hashToken, looksLikeToken, newEmailCode, safeEqualHex } from "./token";
import { rateLimited } from "./rate-limit";
import { linkStatus, SHARE_DIAGRAMS_JOB } from "./service";
import { jobQueue } from "@/platform/jobs";
import { outbox } from "@/platform/outbox/schema";
import { cachedDiagrams, diagramHash } from "@/modules/render/diagram-cache";
import { svgDataUrl } from "@/modules/render/svg-sanitize";

export type PublicLookup =
  | { ok: true; link: ShareLinkRow }
  | { ok: false; reason: "unavailable" | "rate_limited" };

async function clientMeta() {
  const m = await getRequestMeta();
  return { ip: m.ipAddress, ipHash: hashIp(m.ipAddress), ua: m.userAgent?.slice(0, 300) ?? null };
}

async function logView(linkId: string | null, outcome: (typeof shareViews.$inferInsert)["outcome"], meta: { ipHash: string | null; ua: string | null }) {
  await db.insert(shareViews).values({ linkId, outcome, ipHash: meta.ipHash, userAgent: meta.ua }).catch((err) => logger.warn({ err }, "share view log failed"));
}

/** Find a link by token without logging (internal). Constant-time compare on the hash. */
async function findLink(token: string): Promise<ShareLinkRow | null> {
  if (!looksLikeToken(token)) return null;
  const h = hashToken(token);
  const [row] = await db.select().from(shareLinks).where(eq(shareLinks.tokenHash, h)).limit(1);
  if (!row || !safeEqualHex(row.tokenHash, h)) return null;
  return row;
}

/** Resolve a token for a page view: logs the view and bumps the counter when active. */
export async function openShareLink(token: string, kind: "view" | "download" | "demo" | "image" = "view"): Promise<PublicLookup> {
  const meta = await clientMeta();
  if (rateLimited(kind, meta.ipHash)) {
    await logView(null, "rate_limited", meta);
    return { ok: false, reason: "rate_limited" };
  }
  const link = await findLink(token);
  if (!link) {
    await logView(null, "not_found", meta);
    return { ok: false, reason: "unavailable" };
  }
  const status = linkStatus(link);
  if (status !== "active") {
    await logView(link.id, status === "revoked" ? "revoked" : "expired", meta);
    return { ok: false, reason: "unavailable" };
  }
  if (kind === "view") {
    await db.update(shareLinks).set({ viewCount: sql`${shareLinks.viewCount} + 1`, lastViewedAt: new Date() }).where(eq(shareLinks.id, link.id));
    await logView(link.id, "ok", meta);
    if (link.viewCount === 0) {
      await notify({
        to: [link.createdBy],
        type: "share.first_view",
        title: `${link.snapshot.meta.clientName} opened ${link.snapshot.meta.documentNumber} ${link.versionLabel}`,
        href: `/projects/${link.projectId}/exports`,
        entity: { type: "share_link", id: link.id },
      }).catch(() => undefined);
    }
  } else if (kind === "download") {
    await logView(link.id, "download", meta);
  }
  return { ok: true, link };
}

export interface PublicShareView {
  snapshot: ShareSnapshot;
  linkId: string;
  versionLabel: string;
  contentHash: string;
  expiresAt: string;
  requireEmailCode: boolean;
  recipientName: string;
  recipientEmail: string;
  hasPdf: boolean;
  pdfReady: boolean;
  demo: { id: string; tierName: string; versionLabel: string } | null;
  /** A newer baseline of this document exists (never revealed beyond this flag). */
  newerVersionExists: boolean;
  acknowledgements: { signerName: string; signerTitle: string; acknowledgedAt: string; emailVerified: boolean }[];
  statement: string;
  logoDataUrl: string | null;
  /**
   * Drawn diagrams by diagram block id: a `data:image/svg+xml` URL of the sanitized SVG (inert in `<img>`).
   * Blocks without an entry print their Mermaid source.
   */
  diagrams: Record<string, { src: string; width: number | null; height: number | null }>;
}

/**
 * Drawn diagrams of a snapshot, from the render cache only (the page never starts Chrome). When some are not
 * drawn yet (the creation-time job has not run, or the cache was cleared), a worker job is queued once per link.
 */
async function snapshotDiagrams(link: ShareLinkRow): Promise<PublicShareView["diagrams"]> {
  const blocks = link.snapshot.blocks.filter((b): b is Extract<(typeof link.snapshot.blocks)[number], { type: "diagram" }> => b.type === "diagram" && b.source.trim().length > 0);
  if (!blocks.length) return {};
  const cache = await cachedDiagrams(blocks.map((b) => b.source)).catch((err) => {
    logger.warn({ err }, "share page: diagram cache unavailable");
    return null;
  });
  if (!cache) return {};
  const out: PublicShareView["diagrams"] = {};
  let missing = false;
  for (const b of blocks) {
    const d = cache.get(diagramHash(b.source));
    if (!d) missing = true;
    else if (d.status === "ok" && d.svg) out[b.id] = { src: svgDataUrl(d.svg), width: d.width, height: d.height };
  }
  if (missing) await requestShareDiagrams(link.id).catch((err) => logger.warn({ err }, "share page: diagram job not queued"));
  return out;
}

/** At most one diagram job per link per this many minutes, however many anonymous views arrive. */
export const SHARE_DIAGRAMS_REQUEST_INTERVAL_MINUTES = 15;

/**
 * Queue the worker job that draws a link's diagrams, unless one was queued for this link recently (pending or
 * dispatched). A public GET must never turn into an outbox and pg-boss write per request: when a drawing stays
 * missing (an invalid source, a worker that is down) every view would otherwise queue another job.
 * Returns whether a job was queued.
 */
export async function requestShareDiagrams(linkId: string): Promise<boolean> {
  const key = `share-diagrams:${linkId}`;
  const since = new Date(Date.now() - SHARE_DIAGRAMS_REQUEST_INTERVAL_MINUTES * 60_000);
  const [recent] = await db
    .select({ id: outbox.id })
    .from(outbox)
    .where(and(eq(outbox.name, SHARE_DIAGRAMS_JOB), eq(outbox.singletonKey, key), gt(outbox.createdAt, since)))
    .limit(1);
  if (recent) return false;
  await jobQueue.enqueue(SHARE_DIAGRAMS_JOB, { linkId }, { singletonKey: key });
  return true;
}

/** Everything the public page needs, derived from the frozen snapshot only. */
export async function publicShareView(link: ShareLinkRow, logoDataUrl: string | null): Promise<PublicShareView> {
  const [doc] = await db
    .select({ currentVersionId: specBaselines.versionId })
    .from(specDocuments)
    .leftJoin(specBaselines, eq(specBaselines.id, specDocuments.currentBaselineId))
    .where(eq(specDocuments.id, link.documentId))
    .limit(1);
  const [pdf] = link.pdfArtifactId ? await db.select({ status: exportArtifacts.status }).from(exportArtifacts).where(eq(exportArtifacts.id, link.pdfArtifactId)) : [];
  const [demo] = link.demoId
    ? await db.select({ id: demos.id, tierName: demos.tierName, versionLabel: demos.versionLabel, status: demos.status }).from(demos).where(eq(demos.id, link.demoId))
    : [];
  const acks = await db.select().from(shareAcknowledgements).where(eq(shareAcknowledgements.linkId, link.id)).orderBy(desc(shareAcknowledgements.acknowledgedAt));
  return {
    snapshot: link.snapshot,
    linkId: link.id,
    versionLabel: link.versionLabel,
    contentHash: link.contentHash,
    expiresAt: link.expiresAt.toISOString(),
    requireEmailCode: link.requireEmailCode,
    recipientName: link.recipientName,
    recipientEmail: link.recipientEmail,
    hasPdf: Boolean(link.pdfArtifactId),
    pdfReady: pdf?.status === "ready",
    demo: demo && demo.status === "ready" ? { id: demo.id, tierName: demo.tierName, versionLabel: demo.versionLabel } : null,
    newerVersionExists: Boolean(doc?.currentVersionId && doc.currentVersionId !== link.versionId),
    acknowledgements: acks.map((a) => ({ signerName: a.signerName, signerTitle: a.signerTitle, acknowledgedAt: a.acknowledgedAt.toISOString(), emailVerified: a.emailVerified })),
    statement: acknowledgementStatement(link.snapshot.meta, link.snapshot.kit.companyName),
    logoDataUrl,
    diagrams: await snapshotDiagrams(link),
  };
}

/** A share-bound demo frame may load only while its link is active and still embeds that demo. */
export async function shareLinkEmbedsDemo(linkId: string, demoId: string): Promise<boolean> {
  const [link] = await db.select({ revokedAt: shareLinks.revokedAt, expiresAt: shareLinks.expiresAt, demoId: shareLinks.demoId }).from(shareLinks).where(eq(shareLinks.id, linkId)).limit(1);
  return Boolean(link && linkStatus(link) === "active" && link.demoId === demoId);
}

// ------------------------------------------------------------------ files served through a link

/**
 * The stored PDF of the link's version/audience (DOC-06: re-served, never re-rendered), or
 * an image that the FROZEN client snapshot references. Nothing else is reachable.
 */
export async function sharedFile(link: ShareLinkRow, what: { kind: "pdf" } | { kind: "image"; fileId: string }) {
  let fileId: string | null = null;
  if (what.kind === "pdf") {
    if (!link.pdfArtifactId) return null;
    const [a] = await db.select({ fileId: exportArtifacts.fileId, status: exportArtifacts.status, audience: exportArtifacts.audience }).from(exportArtifacts).where(eq(exportArtifacts.id, link.pdfArtifactId));
    if (!a || a.status !== "ready" || a.audience !== link.audience) return null;
    fileId = a.fileId;
  } else {
    const referenced = link.snapshot.blocks.some((b) => b.type === "image" && b.fileId === what.fileId);
    if (!referenced) return null;
    // Only the project's own spec images, whatever id the frozen snapshot carries.
    if (!(await specImagesOfProject(db, link.projectId, [what.fileId])).has(what.fileId)) return null;
    fileId = what.fileId;
  }
  if (!fileId) return null;
  const [f] = await db.select().from(files).where(eq(files.id, fileId)).limit(1);
  if (!f || f.deletedAt) return null;
  if (what.kind === "image" && !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(f.contentType)) return null;
  const obj = await storageDriver().get(f.storageKey);
  return { body: obj.body, size: obj.size, contentType: f.contentType, filename: f.filename };
}

// ------------------------------------------------------------------ email code + acknowledgement

export const requestCodeSchema = z.object({
  token: z.string().max(100),
  name: z.string().trim().min(2, "Enter your full name.").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(200),
});

export const acknowledgeSchema = z.object({
  token: z.string().max(100),
  name: z.string().trim().min(2, "Enter your full name.").max(120),
  title: z.string().trim().max(120).default(""),
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(200),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from the email.").optional(),
  confirm: z.literal(true, { error: "Tick the box to confirm you have read this version." }),
});

export type PublicResult = { ok: true; message?: string } | { ok: false; message: string; fieldErrors?: Record<string, string> };

/** Wrong guesses allowed per emailed code. */
export const MAX_CODE_ATTEMPTS = 5;

const UNAVAILABLE: PublicResult = { ok: false, message: "This link is no longer available. Ask your contact for a new one." };

/** Send a one-time code to the signer's email (10 minutes, 5 attempts). */
export async function requestAcknowledgementCode(raw: unknown): Promise<PublicResult> {
  const parsed = requestCodeSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Check the highlighted fields.", fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const meta = await clientMeta();
  if (rateLimited("code", meta.ipHash)) return { ok: false, message: "Too many codes requested. Wait a few minutes and try again." };
  const link = await findLink(parsed.data.token);
  if (!link || linkStatus(link) !== "active") return UNAVAILABLE;
  if (link.recipientEmail && link.recipientEmail !== parsed.data.email) {
    return { ok: false, message: "Use the email address this document was shared with.", fieldErrors: { email: "This link was shared with a different address." } };
  }
  // Per-link and per-recipient caps hold even when the caller rotates IP addresses.
  if (rateLimited("codeLink", link.id) || rateLimited("codeRecipient", `${link.id}:${parsed.data.email}`)) {
    return { ok: false, message: "Too many codes requested. Wait a few minutes and try again." };
  }
  const code = newEmailCode();
  await db.insert(shareEmailCodes).values({ linkId: link.id, email: parsed.data.email, codeHash: hashEmailCode(link.id, parsed.data.email, code), expiresAt: addMinutes(new Date(), 10) });
  const m = link.snapshot.meta;
  const mode = await sendEmail({
    to: parsed.data.email,
    subject: `Your code to acknowledge ${m.documentNumber}`,
    title: `Your code is ${code}`,
    body: `Enter this code on the page for ${m.title} (${link.versionLabel}) to record your acknowledgement. It expires in 10 minutes. If you did not ask for it, ignore this email.`,
    href: `/share/${parsed.data.token}#acknowledge`,
    ctaLabel: "Back to the document",
  });
  // Development only (the email guard is active): the email was logged, not delivered, so the
  // code goes to the server log or nobody could acknowledge locally. Never in a real deployment.
  if (mode === "logged" && emailSettings().devGuard) logger.info({ linkId: link.id, devCode: code }, "share email code (dev only, email not sent)");
  return { ok: true, message: `We sent a 6-digit code to ${parsed.data.email}.` };
}

/** Record the acknowledgement (append-only), bound to the pinned version's content hash. */
export async function acknowledgeShare(raw: unknown): Promise<PublicResult> {
  const parsed = acknowledgeSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Check the highlighted fields.", fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const input = parsed.data;
  const meta = await clientMeta();
  if (rateLimited("ack", meta.ipHash)) return { ok: false, message: "Too many attempts. Wait a few minutes and try again." };
  const link = await findLink(input.token);
  if (!link || linkStatus(link) !== "active") return UNAVAILABLE;
  if (link.recipientEmail && link.recipientEmail !== input.email) return { ok: false, message: "Use the email address this document was shared with.", fieldErrors: { email: "This link was shared with a different address." } };

  let verified = false;
  if (link.requireEmailCode) {
    if (!input.code) return { ok: false, message: "Enter the code we emailed you.", fieldErrors: { code: "Enter the 6-digit code from the email." } };
    const [row] = await db
      .select()
      .from(shareEmailCodes)
      .where(and(eq(shareEmailCodes.linkId, link.id), eq(shareEmailCodes.email, input.email), isNull(shareEmailCodes.consumedAt), gt(shareEmailCodes.expiresAt, new Date())))
      .orderBy(desc(shareEmailCodes.createdAt))
      .limit(1);
    const expired: PublicResult = { ok: false, message: "That code has expired. Request a new one.", fieldErrors: { code: "Request a new code." } };
    if (!row || row.attempts >= MAX_CODE_ATTEMPTS) return expired;
    // Check-and-update in ONE statement each, guarded on the row's state: parallel guesses can never exceed the
    // attempt limit, and one code can be consumed (and acknowledged with) only once.
    const live = and(eq(shareEmailCodes.id, row.id), isNull(shareEmailCodes.consumedAt), lt(shareEmailCodes.attempts, MAX_CODE_ATTEMPTS), gt(shareEmailCodes.expiresAt, new Date()));
    if (!safeEqualHex(row.codeHash, hashEmailCode(link.id, input.email, input.code))) {
      const counted = await db.update(shareEmailCodes).set({ attempts: sql`${shareEmailCodes.attempts} + 1` }).where(live).returning({ id: shareEmailCodes.id });
      if (!counted.length) return expired;
      return { ok: false, message: "That code is not right. Check the latest email and try again.", fieldErrors: { code: "The code does not match." } };
    }
    const consumed = await db.update(shareEmailCodes).set({ consumedAt: new Date() }).where(live).returning({ id: shareEmailCodes.id });
    if (!consumed.length) return expired;
    verified = true;
  }

  const statement = acknowledgementStatement(link.snapshot.meta, link.snapshot.kit.companyName);
  const [ack] = await db
    .insert(shareAcknowledgements)
    .values({
      linkId: link.id,
      documentId: link.documentId,
      versionId: link.versionId,
      versionLabel: link.versionLabel,
      contentHash: link.contentHash,
      signerName: input.name,
      signerTitle: input.title,
      signerEmail: input.email,
      statement,
      statementVersion: ACK_STATEMENT_VERSION,
      emailVerified: verified,
      ipAddress: meta.ip,
      userAgent: meta.ua,
    })
    .returning({ id: shareAcknowledgements.id });
  await audit(null, "share.acknowledged", { type: "share_acknowledgement", id: ack.id }, { linkId: link.id, versionId: link.versionId, emailVerified: verified });

  const [project] = await db.select({ ownerId: projects.ownerId }).from(projects).where(eq(projects.id, link.projectId));
  const m = link.snapshot.meta;
  await notify({
    to: [link.createdBy, ...(project?.ownerId ? [project.ownerId] : [])],
    type: "share.acknowledged",
    title: `${input.name} acknowledged ${m.documentNumber} ${link.versionLabel}`,
    body: `${m.clientName} · ${m.title}${verified ? " · email verified" : ""}`,
    href: `/projects/${link.projectId}/exports`,
    entity: { type: "share_link", id: link.id },
  }).catch((err) => logger.warn({ err }, "share ack notify failed"));
  return { ok: true, message: "Thank you. Your acknowledgement is recorded." };
}
