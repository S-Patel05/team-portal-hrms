import { createHash } from "node:crypto";
import { estimateTokens } from "../cost";
import { AiProviderError, type AiProvider, type GenerateRequest, type GenerateResult } from "./types";

/**
 * Deterministic provider for dev and tests (AI_PROVIDER=fake). Same input → same output,
 * streams in small chunks like a real model, reports plausible usage so the ledger,
 * budgets and progress UI behave exactly as in production. Never calls the network.
 *
 * Parity with the Anthropic adapter: the request must end with a user turn (no prefill), and a
 * structured answer is shaped like constrained decoding would shape it: keys the schema does not
 * declare are dropped, so a fixture written for a wider schema cannot smuggle extra fields past a
 * narrower one (e.g. the module vs narrative section schemas). Usage reports cache reads for the
 * cached system prefix and thinking tokens inside output tokens, as the real API does.
 */
export class FakeProvider implements AiProvider {
  readonly id = "fake" as const;
  constructor(private readonly opts: { chunkDelayMs?: number } = {}) {}

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    if (req.signal?.aborted) throw new AiProviderError("The AI call was cancelled.", false);
    if (req.messages[req.messages.length - 1]?.role !== "user") throw new AiProviderError("The request must end with a user turn (no assistant prefill).", false);
    // The Messages API also rejects a conversation that opens with an assistant turn (400).
    if (req.messages[0]?.role !== "user") throw new AiProviderError("The request must start with a user turn.", false);
    const raw = req.fake ? req.fake(req) : req.jsonSchema ? JSON.stringify(fakeFromSchema(req.jsonSchema.schema, seedOf(req))) : defaultReply(req);
    const text = req.jsonSchema ? conformText(raw, req.jsonSchema.schema) : raw;

    const delay = this.opts.chunkDelayMs ?? 12;
    if (req.onText) {
      const chunks = text.match(/[\s\S]{1,24}/g) ?? [];
      for (const c of chunks) {
        if (req.signal?.aborted) throw new AiProviderError("The AI call was cancelled.", false);
        req.onText(c);
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
      }
    }
    const inputText = req.system.map((s) => s.text).join("\n") + req.messages.map((m) => (typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : "x".repeat(4000))).join("\n"))).join("\n");
    const out = estimateTokens(text);
    const thinking = Math.ceil(out * 0.25);
    const cacheable = req.system.some((s) => s.cache) ? estimateTokens(req.system.map((s) => s.text).join("\n")) : 0;
    return {
      provider: "fake",
      model: req.model,
      text,
      stopReason: "end",
      iterations: [
        {
          model: req.model,
          usage: {
            inputTokens: Math.max(1, estimateTokens(inputText) - cacheable),
            outputTokens: out + thinking,
            cacheReadTokens: cacheable,
            cacheWrite5mTokens: 0,
            cacheWrite1hTokens: 0,
            thinkingTokens: thinking,
          },
        },
      ],
      requestId: `fake_${seedOf(req).slice(0, 16)}`,
      raw: [{ type: "text", text }],
    };
  }
}

function seedOf(req: GenerateRequest): string {
  const h = createHash("sha256");
  h.update(req.model);
  for (const s of req.system) h.update(s.text);
  for (const m of req.messages) h.update(typeof m.content === "string" ? m.content : JSON.stringify(m.content.map((p) => (p.type === "text" ? p.text : p.type))));
  return h.digest("hex");
}

function lastUserText(req: GenerateRequest): string {
  const m = [...req.messages].reverse().find((x) => x.role === "user");
  if (!m) return "";
  return typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : "")).join(" ");
}

function defaultReply(req: GenerateRequest): string {
  const q = lastUserText(req).replace(/\s+/g, " ").trim().slice(0, 160);
  return `This is a simulated engine reply (AI_PROVIDER=fake), so no AI provider was called.\n\nYou asked: “${q}”.\n\nWith a connected Anthropic key, the engine answers from this project’s source digests and chat history, cites the source each point comes from, and lists what still needs discovery.`;
}

/** Drop object keys a JSON Schema does not declare (what constrained decoding guarantees). Non-JSON text passes through. */
function conformText(text: string, schema: Record<string, unknown>): string {
  try {
    return JSON.stringify(conformToSchema(JSON.parse(text), schema));
  } catch {
    return text;
  }
}

export function conformToSchema(value: unknown, schema: Record<string, unknown>): unknown {
  if (schema.type === "object" && value && typeof value === "object" && !Array.isArray(value)) {
    const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([k]) => k in props).map(([k, v]) => [k, conformToSchema(v, props[k])]));
  }
  if (schema.type === "array" && Array.isArray(value)) {
    const items = (schema.items ?? {}) as Record<string, unknown>;
    return value.map((v) => conformToSchema(v, items));
  }
  return value;
}

/** Deterministic value for a flat JSON Schema (objects, arrays, strings, enums, numbers). */
export function fakeFromSchema(schema: Record<string, unknown>, seed: string, path = "$"): unknown {
  const type = schema.type;
  const pick = (n: number) => parseInt(createHash("sha1").update(seed + path).digest("hex").slice(0, 8), 16) % Math.max(1, n);
  if (Array.isArray(schema.enum)) return schema.enum[pick(schema.enum.length)];
  if (type === "object") {
    const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    return Object.fromEntries(Object.entries(props).map(([k, v]) => [k, fakeFromSchema(v, seed, `${path}.${k}`)]));
  }
  if (type === "array") {
    const items = (schema.items ?? { type: "string" }) as Record<string, unknown>;
    return [0, 1].map((i) => fakeFromSchema(items, seed, `${path}[${i}]`));
  }
  if (type === "integer" || type === "number") return pick(10);
  if (type === "boolean") return pick(2) === 1;
  return `Sample ${path.split(".").pop()?.replace(/\[\d+\]/, "") ?? "value"} ${pick(100)}`;
}
