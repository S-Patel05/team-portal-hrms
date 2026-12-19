import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { publish } from "@/platform/realtime/publish";
import { getFileRow } from "@/platform/storage";
import { storageDriver } from "@/platform/storage/drivers";
import type { AiContentPart } from "@/modules/ai/providers/types";
import { engineSources, type SourceDigest } from "../schema";
import { ExtractionRefusedError, extractText, needsIsolation, type Extracted } from "../extract";
import { extractTextIsolated } from "../extract-isolated";
import { READER_PROMPT_VERSION, READER_SYSTEM, SOURCE_DIGEST_JSON_SCHEMA, heuristicDigest, readerUserText, sourceDigestValidator } from "../quarantine";
import { projectChannel } from "../runs";
import { checkDigestQuotes, markDigestQuotesUnverifiable } from "../quotes";
import { UserFacingError } from "../runner";
import type { RunKind, StepContext } from "./registry";

/** Largest PDF sent to the reader as a document block (provider request limit is 32 MB). */
const MAX_PDF_FOR_READER = 20 * 1024 * 1024;
const MAX_IMAGE_FOR_READER = 5 * 1024 * 1024;
const READER_TEXT_CHARS = 350_000;

async function readStoredFile(fileId: string): Promise<Buffer> {
  const file = await getFileRow(fileId);
  if (!file || file.deletedAt) throw new UserFacingError("The stored file is missing.");
  const obj = await storageDriver().get(file.storageKey);
  const chunks: Buffer[] = [];
  for await (const c of obj.body) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks);
}

async function loadSource(sourceId: string, projectId: string) {
  const [s] = await db.select().from(engineSources).where(eq(engineSources.id, sourceId)).limit(1);
  // A run may only touch sources of its own project (ids come from the server-side run record).
  if (!s || s.projectId !== projectId) throw new UserFacingError("Source not found in this project.");
  return s;
}

/** Step 1: extract text and run hygiene checks (no AI). */
export async function extractSource(ctx: StepContext, sourceId: string) {
  const s = await loadSource(sourceId, ctx.project.id);
  if (s.deletedAt) return { skipped: true };
  await db.update(engineSources).set({ status: "processing", statusMessage: null }).where(eq(engineSources.id, s.id));
  await publish(db, projectChannel(s.projectId), { type: "sources.changed" });
  let text: string;
  let meta;
  if (s.kind === "file") {
    if (!s.fileId) throw new UserFacingError("This source has no file.");
    await ctx.note("Extracting text");
    const buf = await readStoredFile(s.fileId);
    let ex: Extracted;
    try {
      ex = needsIsolation(s.contentType) ? await extractTextIsolated(buf, s.contentType, s.title) : await extractText(buf, s.contentType, s.title);
    } catch (err) {
      if (!(err instanceof ExtractionRefusedError)) throw err;
      // A PDF is still read by the AI reader from the pages themselves; other containers are not.
      if (s.contentType !== "application/pdf") throw new UserFacingError(err.message);
      ex = { text: "", meta: { method: "pdf-text-layer", textLayer: "unreliable", characters: 0, words: 0, warnings: [`${err.message} The AI reader reads the pages directly; quotes from it cannot be checked mechanically.`] } };
    }
    text = ex.text;
    meta = ex.meta;
  } else {
    const ex = await extractText(Buffer.from(s.extractedText ?? "", "utf8"), "text/plain", s.title);
    text = ex.text;
    meta = { ...ex.meta, method: s.kind === "connector" ? "connector-findings" : "pasted-text" };
  }
  await db.update(engineSources).set({ extractedText: text, extraction: meta }).where(eq(engineSources.id, s.id));
  return { characters: text.length, flags: meta.flags ?? [], method: meta.method };
}

/** Step 2: quarantined reader → validated digest. No tools, one source, no other context. */
export async function readSource(ctx: StepContext, sourceId: string): Promise<{ digest: SourceDigest; model: string }> {
  const s = await loadSource(sourceId, ctx.project.id);
  const text = (s.extractedText ?? "").slice(0, READER_TEXT_CHARS);
  const content: AiContentPart[] = [];
  let mediaNote = "";
  if (s.kind === "file" && s.fileId) {
    if (s.contentType === "application/pdf" && s.sizeBytes <= MAX_PDF_FOR_READER) {
      content.push({ type: "pdf", base64: (await readStoredFile(s.fileId)).toString("base64"), filename: s.title });
      mediaNote = "The PDF is attached; the extracted text layer below may be incomplete.";
    } else if (s.contentType.startsWith("image/") && s.sizeBytes <= MAX_IMAGE_FOR_READER && s.contentType !== "image/gif") {
      content.push({ type: "image", base64: (await readStoredFile(s.fileId)).toString("base64"), mediaType: s.contentType as "image/png" | "image/jpeg" | "image/webp" });
      mediaNote = "The image is attached; describe what it shows (screens, fields, workflows, numbers).";
    }
  }
  if (!text && content.length === 0) {
    return {
      digest: { summary: `${s.title} has no readable content.`, documentType: "Unknown", facts: [], openQuestions: [], suspiciousInstructions: [] },
      model: "none",
    };
  }
  content.push({ type: "text", text: [mediaNote, readerUserText(s.title, text || "(no text layer)", s.note)].filter(Boolean).join("\n\n") });

  await ctx.note(`Reading ${s.title.slice(0, 80)}`);
  const result = await ctx.ai("reader", {
    system: [{ text: READER_SYSTEM, cache: "5m" }],
    messages: [{ role: "user", content }],
    jsonSchema: { name: "source_digest", schema: SOURCE_DIGEST_JSON_SCHEMA as unknown as Record<string, unknown> },
    fake: () => JSON.stringify(heuristicDigest(s.title, text)),
  });
  if (result.stopReason === "refusal") throw new UserFacingError("The AI reader declined to read this source. Review it manually.");
  if (result.stopReason === "max_tokens") throw new UserFacingError("The source produced more findings than the reader could return. Split it into smaller files.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.text);
  } catch {
    throw new UserFacingError("The reader returned malformed output.");
  }
  const checked = sourceDigestValidator.safeParse(parsed);
  if (!checked.success) throw new UserFacingError("The reader’s output did not match the digest schema.");
  // Reader quotes are model output: check each against the ORIGINAL extracted text now, so every
  // consumer sees which facts are unverifiable (kept, marked quoteCheck = "failed").
  // A scanned image or a PDF without a reliable text layer has nothing to check against: its
  // quotes are "unverifiable" (the reader saw the pages), not "failed" (likely invented).
  const noTextLayer = !(s.extractedText ?? "").trim() && (s.extraction?.textLayer === "missing" || s.extraction?.textLayer === "unreliable");
  const digest = noTextLayer ? markDigestQuotesUnverifiable(checked.data) : checkDigestQuotes(checked.data, s.extractedText ?? "");
  if (noTextLayer && digest.facts.length > 0) await ctx.note(`${digest.facts.length} quotes cannot be checked mechanically (no reliable text layer); they are marked unverifiable`);
  const unverified = digest.facts.filter((f) => f.quoteCheck === "failed").length;
  if (unverified > 0) await ctx.note(`${unverified} of ${digest.facts.length} quotes could not be found in the source text; they are flagged for review`);
  return { digest, model: result.provider === "fake" ? `${result.model} (simulated)` : result.model };
}

export async function saveDigest(projectId: string, sourceId: string, digest: SourceDigest, model: string) {
  await db
    .update(engineSources)
    .set({ digest, digestModel: model, status: "ready", statusMessage: null })
    .where(eq(engineSources.id, sourceId));
  await publish(db, projectChannel(projectId), { type: "sources.changed" });
}

export const sourceDigestKind: RunKind = {
  kind: "source_digest",
  label: "Source reading",
  notifyOnFinish: false,
  async execute(stepKey, ctx) {
    const sourceId = String(ctx.run.input.sourceId);
    if (stepKey === "extract") return extractSource(ctx, sourceId);
    if (stepKey === "read") {
      const s = await loadSource(sourceId, ctx.project.id);
      if (s.deletedAt) return { skipped: true };
      const { digest, model } = await readSource(ctx, sourceId);
      await saveDigest(ctx.project.id, sourceId, digest, model);
      return { facts: digest.facts.length, openQuestions: digest.openQuestions.length, suspicious: digest.suspiciousInstructions.length, model, promptVersion: READER_PROMPT_VERSION };
    }
    throw new Error(`Unknown step ${stepKey}`);
  },
  async onStopped(tx, run, status, message) {
    const sourceId = String(run.input.sourceId);
    const [s] = await tx.select({ extractedText: engineSources.extractedText, digest: engineSources.digest }).from(engineSources).where(eq(engineSources.id, sourceId));
    if (!s) return;
    const extracted = s.extractedText !== null;
    await tx
      .update(engineSources)
      .set({
        status: extracted ? "ready" : "failed",
        statusMessage:
          status === "cancelled"
            ? "Reading was cancelled."
            : extracted
              ? `Text extracted, but the AI digest is missing: ${message}`.slice(0, 400)
              : message.slice(0, 400),
      })
      .where(eq(engineSources.id, sourceId));
    await publish(tx, projectChannel(run.projectId), { type: "sources.changed" });
  },
};
