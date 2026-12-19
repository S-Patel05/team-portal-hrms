/**
 * What each Anthropic model accepts, so the adapter never sends a parameter a model rejects with a
 * 400 (claude-api skill, "Thinking & Effort"). Pure and client-safe (the AI admin page uses it to
 * explain a model choice).
 *
 *  - Adaptive thinking (`thinking: {type: "adaptive"}`): Claude 4.6 and later (Opus 4.6/4.7/4.8,
 *    Sonnet 4.6, Opus 5/5.5, Sonnet 5/5.5, Haiku 5.5, Fable, Mythos). On Opus 5.5, Fable and Haiku
 *    5.5 thinking is always on anyway; explicit "disabled" or `budget_tokens` would 400, so the
 *    adapter never sends either.
 *  - Effort (`output_config.effort`): the same models plus Opus 4.5 (low/medium/high only). `xhigh`
 *    arrived with Opus 4.7, so Opus/Sonnet 4.6 get `high` instead. Older models (Sonnet 4.5,
 *    Haiku 4.5, ...) get no effort and no thinking: they run on their defaults.
 *  - Server-side refusal fallback (`fallbacks: "default"`): Fable 5/5.1/5.2, Opus 5/5.5, Sonnet 5.5.
 */
import type { AiEffort } from "./types";

export interface ModelCapabilities {
  adaptiveThinking: boolean;
  /** Effort levels the model accepts; empty = do not send effort. */
  efforts: readonly AiEffort[];
  serverFallback: boolean;
}

const ALL: readonly AiEffort[] = ["low", "medium", "high", "xhigh", "max"];
const NO_XHIGH: readonly AiEffort[] = ["low", "medium", "high", "max"];
const BASIC: readonly AiEffort[] = ["low", "medium", "high"];

/** Strip a platform prefix / date or `@` version suffix: "anthropic.claude-opus-5-5" → "claude-opus-5-5". */
function baseId(model: string): string {
  return model
    .trim()
    .toLowerCase()
    .replace(/^anthropic\./, "")
    .replace(/[@-]\d{8}$/, "")
    .replace(/\[1m\]$/, "");
}

export function modelCapabilities(model: string): ModelCapabilities {
  const id = baseId(model);
  const serverFallback = /^claude-(opus-5-5|opus-5|fable-5|fable-5-1|fable-5-2|sonnet-5-5)$/.test(id);
  // Fable, Mythos and every Claude 5.x model: adaptive thinking + all five effort levels.
  if (/^claude-(fable|mythos)-/.test(id) || /^claude-(opus|sonnet|haiku)-5(-\d+)?$/.test(id)) {
    return { adaptiveThinking: true, efforts: ALL, serverFallback };
  }
  if (/^claude-opus-4-(7|8)$/.test(id)) return { adaptiveThinking: true, efforts: ALL, serverFallback };
  if (/^claude-(opus|sonnet)-4-6$/.test(id)) return { adaptiveThinking: true, efforts: NO_XHIGH, serverFallback };
  if (/^claude-opus-4-5$/.test(id)) return { adaptiveThinking: false, efforts: BASIC, serverFallback };
  // Unknown or older models: send neither (a missing parameter never 400s; a rejected one does).
  // New model ids that follow the claude-<family>-<major>[-<minor>] scheme with major >= 5 are assumed current.
  const m = /^claude-[a-z]+-(\d+)(?:-(\d+))?$/.exec(id);
  if (m && Number(m[1]) >= 5) return { adaptiveThinking: true, efforts: ALL, serverFallback };
  return { adaptiveThinking: false, efforts: [], serverFallback };
}

/** The effort to send for a configured effort: itself when accepted, else the nearest lower accepted level, else none. */
export function effortFor(model: string, wanted: AiEffort): AiEffort | null {
  const { efforts } = modelCapabilities(model);
  if (!efforts.length) return null;
  if (efforts.includes(wanted)) return wanted;
  const order: AiEffort[] = ["low", "medium", "high", "xhigh", "max"];
  for (let i = order.indexOf(wanted); i >= 0; i--) if (efforts.includes(order[i])) return order[i];
  return efforts[0];
}
