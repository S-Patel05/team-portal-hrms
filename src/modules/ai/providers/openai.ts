import "server-only";
import OpenAI from "openai";
import type { AiContentPart, AiProvider, GenerateRequest, GenerateResult } from "./types";
import { AiProviderError } from "./types";
import { classifyHttpError, httpErrorFields, messageFor, type ProviderFlavor } from "./classify";
import { dropOptionalNulls, toStrictSchema } from "./openai-schema";
import { withoutAmbientEnv } from "./ambient";
import type { AiEffort } from "../types";

type InputContent = OpenAI.Responses.ResponseInputMessageContentList;
type Flavor = "openai" | "xai" | "compatible";

export const OPENAI_API_URL = "https://api.openai.com/v1";
/** xAI has no official JS SDK; its Responses API is OpenAI-compatible (docs.x.ai quickstart). */
export const XAI_API_URL = "https://api.x.ai/v1";

/** Turns a base64 PDF into plain text (default: the engine's isolated extractor). */
export type PdfToText = (base64: string, filename: string) => Promise<string>;

const defaultPdfToText: PdfToText = async (base64, filename) => {
  const { extractTextIsolated } = await import("@/modules/engine/extract-isolated");
  const ex = await extractTextIsolated(Buffer.from(base64, "base64"), "application/pdf", filename);
  return ex.text;
};

export interface OpenAIClientOptions {
  apiKey: string;
  /** "xai" targets api.x.ai; "compatible" an admin-configured endpoint (`baseURL` required). */
  flavor?: Flavor;
  baseURL?: string;
  /** SDK-level retries before the error reaches the credential chain (the chain uses 0). */
  maxRetries?: number;
  pdfToText?: PdfToText;
}

/**
 * Reasoning effort per model family. GPT-6.x takes low…max ("none" is rejected); xAI Grok 4.7 takes
 * low…xhigh; older OpenAI reasoning models take low/medium/high. Unknown models get the nearest
 * conservative level rather than a value that could 400.
 */
export function reasoningEffortFor(flavor: Flavor, model: string, wanted: AiEffort): "low" | "medium" | "high" | "xhigh" | "max" {
  const m = model.toLowerCase();
  const clamp = (allowed: readonly string[]) => {
    const order: AiEffort[] = ["low", "medium", "high", "xhigh", "max"];
    for (let i = order.indexOf(wanted); i >= 0; i--) if (allowed.includes(order[i])) return order[i];
    return "low";
  };
  if (flavor === "xai") return clamp(/^grok-4\.7/.test(m) ? ["low", "medium", "high", "xhigh"] : ["low", "medium", "high"]);
  if (/^gpt-6/.test(m)) return wanted;
  return clamp(["low", "medium", "high"]);
}

/**
 * OpenAI Responses API adapter, also used for xAI Grok (OpenAI-compatible Responses endpoint)
 * and admin-configured OpenAI-compatible endpoints. Streamed with `finalResponse()`, reasoning
 * effort, strict JSON-schema output, PDFs as input_file (xAI: extracted to text locally, because
 * attaching a file there switches on a paid server-side search tool), images as input_image (xAI:
 * PNG/JPEG only), usage incl. cached, cache-write and reasoning tokens, refusal detection, and
 * `store: false` so neither provider keeps the conversation.
 */
export class OpenAIProvider implements AiProvider {
  readonly id: "openai" | "xai";
  private readonly client: OpenAI;
  private readonly flavor: Flavor;
  private readonly pdfToText: PdfToText;

  constructor(opts: string | OpenAIClientOptions) {
    const o: OpenAIClientOptions = typeof opts === "string" ? { apiKey: opts } : opts;
    this.flavor = o.flavor ?? (o.baseURL ? "compatible" : "openai");
    this.id = this.flavor === "xai" ? "xai" : "openai";
    this.pdfToText = o.pdfToText ?? defaultPdfToText;
    const baseURL = this.flavor === "xai" ? XAI_API_URL : this.flavor === "compatible" ? o.baseURL : OPENAI_API_URL;
    if (!baseURL) throw new AiProviderError("An OpenAI-compatible endpoint needs a base URL.", false, undefined, "bad_request");
    // Key and base URL are always explicit, and the SDK's ambient variables (OPENAI_CUSTOM_HEADERS,
    // OPENAI_ADMIN_KEY, OPENAI_LOG, ...) are hidden while it is built, so nothing from the worker's
    // environment reaches a provider or a proxy. A compatible endpoint may not redirect (the prompt
    // is never re-sent elsewhere). xAI recommends a long timeout for reasoning models.
    this.client = withoutAmbientEnv(
      () =>
        new OpenAI({
          apiKey: o.apiKey,
          baseURL,
          maxRetries: o.maxRetries ?? 3,
          timeout: this.flavor === "xai" ? 360_000 : 15 * 60 * 1000,
          organization: null,
          project: null,
          logLevel: "warn",
          ...(this.flavor === "compatible" ? { fetchOptions: { redirect: "error" as const } } : {}),
        }),
    );
  }

  private get displayName(): string {
    return this.flavor === "xai" ? "xAI" : this.flavor === "compatible" ? "The OpenAI-compatible endpoint" : "OpenAI";
  }

  private async toInput(content: string | AiContentPart[], degraded: Set<string>): Promise<string | InputContent> {
    if (typeof content === "string") return content;
    const out: InputContent = [];
    for (const p of content) {
      if (p.type === "pdf") {
        if (this.flavor === "xai") {
          let text: string;
          try {
            text = await this.pdfToText(p.base64, p.filename);
          } catch {
            text = "";
          }
          degraded.add("PDF sent as extracted text");
          out.push({ type: "input_text", text: `<document title=${JSON.stringify(p.filename)}>\n${text || "[No text layer could be read from this PDF.]"}\n</document>` });
        } else {
          out.push({ type: "input_file", filename: p.filename, file_data: `data:application/pdf;base64,${p.base64}` });
        }
      } else if (p.type === "image") {
        if (this.flavor === "xai" && p.mediaType !== "image/png" && p.mediaType !== "image/jpeg") {
          degraded.add(`${p.mediaType} image omitted (provider takes PNG or JPEG only)`);
          out.push({ type: "input_text", text: "[An image was attached here in a format this model cannot read.]" });
        } else {
          out.push({ type: "input_image", detail: "auto", image_url: `data:${p.mediaType};base64,${p.base64}` });
        }
      } else {
        out.push({ type: "input_text", text: p.text });
      }
    }
    return out;
  }

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    const degraded = new Set<string>();
    try {
      const input: OpenAI.Responses.ResponseInput = [];
      for (const m of req.messages) {
        if (m.role === "user") input.push({ role: "user", content: await this.toInput(m.content, degraded) });
        else input.push({ role: "assistant", content: typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : "")).join("") });
      }
      const stream = this.client.responses.stream(
        {
          model: req.model,
          instructions: req.system.map((s) => s.text).join("\n\n"),
          input,
          max_output_tokens: req.maxOutputTokens,
          reasoning: { effort: reasoningEffortFor(this.flavor, req.model, req.effort) },
          // Neither OpenAI nor xAI keeps the conversation (both store responses by default).
          store: false,
          ...(req.jsonSchema
            ? { text: { format: { type: "json_schema" as const, name: req.jsonSchema.name, schema: toStrictSchema(req.jsonSchema.schema), strict: true } } }
            : {}),
        },
        { signal: req.signal },
      );
      if (req.onText) stream.on("response.output_text.delta", (e) => req.onText!(e.delta));
      const res = await stream.finalResponse();

      let refusal: string | null = null;
      for (const item of res.output ?? []) {
        if (item.type === "message") {
          for (const c of item.content) if (c.type === "refusal") refusal = c.refusal;
        }
      }
      const u = res.usage;
      // input_tokens is the TOTAL (cached reads and cache writes included); split it so each part is
      // priced once. Cache writes: 30-minute TTL → the "short" column, 12-hour TTL → the "long" one.
      const cached = u?.input_tokens_details?.cached_tokens ?? 0;
      const writes = u?.input_tokens_details?.cache_write_tokens ?? 0;
      const ttl = u?.input_tokens_details?.cache_write_tokens_details as { ttl_30m_tokens?: number; ttl_12h_tokens?: number } | undefined;
      const longWrites = ttl?.ttl_12h_tokens ?? 0;
      const shortWrites = ttl?.ttl_30m_tokens ?? Math.max(0, writes - longWrites);
      const stopReason = refusal
        ? "refusal"
        : res.status === "incomplete" && res.incomplete_details?.reason === "max_output_tokens"
          ? "max_tokens"
          : res.status === "incomplete" && res.incomplete_details?.reason === "content_filter"
            ? "refusal"
            : res.status === "completed"
              ? "end"
              : "other";
      let text = res.output_text ?? "";
      if (req.jsonSchema && text) {
        // Strict mode sent optional properties as required-and-nullable: hand back the Anthropic shape.
        try {
          text = JSON.stringify(dropOptionalNulls(JSON.parse(text), req.jsonSchema.schema));
        } catch {
          /* malformed JSON is reported by the caller's validation */
        }
      }
      return {
        provider: this.id,
        model: res.model ?? req.model,
        text,
        stopReason,
        refusal: refusal ? { category: null, explanation: refusal } : stopReason === "refusal" ? { category: "content_filter", explanation: null } : undefined,
        iterations: [
          {
            model: res.model ?? req.model,
            usage: {
              inputTokens: Math.max(0, (u?.input_tokens ?? 0) - cached - shortWrites - longWrites),
              outputTokens: u?.output_tokens ?? 0,
              cacheReadTokens: cached,
              cacheWrite5mTokens: shortWrites,
              cacheWrite1hTokens: longWrites,
              thinkingTokens: u?.output_tokens_details?.reasoning_tokens ?? 0,
            },
          },
        ],
        requestId: res.id ?? null,
        raw: res.output,
        ...(degraded.size ? { degraded: [...degraded] } : {}),
      };
    } catch (err) {
      throw mapOpenAIError(err, this.flavor === "xai" ? "xai" : this.flavor === "compatible" ? "compatible" : "openai", this.displayName);
    }
  }
}

/** Typed error chain → safe, classified error for the credential chain (never echoes payloads or keys). */
export function mapOpenAIError(err: unknown, flavor: ProviderFlavor = "openai", name = "OpenAI"): Error {
  if (err instanceof AiProviderError) return err;
  if (err instanceof OpenAI.APIUserAbortError) return new AiProviderError("The AI call was cancelled.", false, undefined, "cancelled");
  if (err instanceof OpenAI.APIConnectionError) return new AiProviderError(messageFor(name, "connection"), true, undefined, "connection");
  if (err instanceof OpenAI.APIError) return classifyHttpError(flavor, name, httpErrorFields(err));
  return err instanceof Error ? err : new Error(String(err));
}
