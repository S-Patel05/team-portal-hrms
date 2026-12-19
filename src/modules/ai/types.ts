/**
 * Client-safe AI constants and helpers (no server imports). Owner: ENGINE.
 */

/** First-party providers the credential chain can call with an API key. */
export const AI_PROVIDERS = ["anthropic", "openai", "gemini", "xai"] as const;
export type AiProviderName = (typeof AI_PROVIDERS)[number];
export type AiProviderId = AiProviderName | "fake";

export function isAiProviderName(v: string): v is AiProviderName {
  return (AI_PROVIDERS as readonly string[]).includes(v);
}

export const AI_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type AiEffort = (typeof AI_EFFORTS)[number];

export const DEFAULT_MODEL = "claude-opus-5-5";

/**
 * Engine tasks with their own model + effort (AIP-02). `analysis`, `generation`, `review`
 * and `demo` are the requirement's four; `chat` and `reader` (the quarantined source
 * reader) are the Phase 4 engine's own calls.
 */
export const AI_TASKS = [
  { key: "analysis", label: "Analysis", description: "Understanding sources, spotting what is unclear and writing questions for the client.", defaultEffort: "high" },
  { key: "generation", label: "Generation", description: "Writing specification sections, client plans and proposal drafts.", defaultEffort: "high" },
  { key: "review", label: "Review", description: "Checking a draft reads consistently, as a first-time reader would.", defaultEffort: "high" },
  { key: "demo", label: "Demo", description: "Click-through demos for each price option.", defaultEffort: "medium" },
  { key: "chat", label: "Project chat", description: "Answers in a project's Ask AI chat.", defaultEffort: "medium" },
  { key: "reader", label: "Source reader", description: "Reads uploaded files and connected systems on its own, with no other access.", defaultEffort: "low" },
] as const satisfies readonly { key: string; label: string; description: string; defaultEffort: AiEffort }[];

export type AiTaskKey = (typeof AI_TASKS)[number]["key"];
export const AI_TASK_KEYS = AI_TASKS.map((t) => t.key) as AiTaskKey[];

export function isAiTaskKey(v: string): v is AiTaskKey {
  return (AI_TASK_KEYS as string[]).includes(v);
}

export const PROVIDER_LABELS: Record<AiProviderId, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  gemini: "Google Gemini",
  xai: "xAI Grok",
  fake: "Simulated (dev)",
};

/** The model a provider's credentials use when nothing more specific is mapped (research 2026-11-25). */
export const PROVIDER_DEFAULT_MODELS: Record<AiProviderName, string> = {
  anthropic: DEFAULT_MODEL,
  openai: "gpt-6.2-astra",
  gemini: "gemini-4-carbon",
  xai: "grok-4.7",
};

/** Where an admin creates each provider's API key (shown in Admin → AI). */
export const PROVIDER_CONSOLES: Record<AiProviderName, string> = {
  anthropic: "console.anthropic.com",
  openai: "platform.openai.com",
  gemini: "aistudio.google.com",
  xai: "console.x.ai",
};

/**
 * A claude.ai / Claude Code subscription sign-in token (OAuth access or refresh token). Third-party
 * apps may not use subscription sign-in or its limits, so these are refused everywhere: the
 * credential chain takes Console / Platform API keys only.
 */
export function looksLikeSubscriptionToken(key: string): boolean {
  return /^sk-ant-(oat|ort)\d*-/i.test(key.trim());
}

/** Basic shape check for pasted keys (never logged). */
export function looksLikeProviderKey(provider: AiProviderName, key: string): boolean {
  const k = key.trim();
  if (k.length < 20 || k.length > 400 || /\s/.test(k)) return false;
  if (looksLikeSubscriptionToken(k)) return false;
  switch (provider) {
    case "anthropic":
      return k.startsWith("sk-ant-");
    case "openai":
      return k.startsWith("sk-") && !k.startsWith("sk-ant-");
    case "gemini":
      // Google AI Studio keys ("AIza…") and the newer "AQ." auth keys.
      return /^AIza[0-9A-Za-z_-]{20,}$/.test(k) || /^AQ\.[0-9A-Za-z_.-]{20,}$/.test(k);
    case "xai":
      return k.startsWith("xai-");
  }
}

export const KEY_HINTS: Record<AiProviderName, { placeholder: string; prefix: string }> = {
  anthropic: { placeholder: "sk-ant-…", prefix: "“sk-ant-”" },
  openai: { placeholder: "sk-…", prefix: "“sk-”" },
  gemini: { placeholder: "AIza…", prefix: "“AIza”" },
  xai: { placeholder: "xai-…", prefix: "“xai-”" },
};

/**
 * Credential chain types (client-safe mirror of `ai_credential_type`). The four first-party
 * API-key types, plus two optional "compatible endpoint" types for corporate proxies (base URL +
 * token) that speak the Anthropic Messages API or the OpenAI Responses API.
 */
export const AI_CREDENTIAL_TYPES = ["anthropic", "openai", "gemini", "xai", "anthropic_compatible", "openai_compatible"] as const;
export type AiCredentialType = (typeof AI_CREDENTIAL_TYPES)[number];

export function isCompatibleType(type: AiCredentialType): type is "anthropic_compatible" | "openai_compatible" {
  return type === "anthropic_compatible" || type === "openai_compatible";
}

export const CREDENTIAL_TYPE_LABELS: Record<AiCredentialType, string> = {
  anthropic: "Anthropic API key",
  openai: "OpenAI API key",
  gemini: "Google Gemini API key",
  xai: "xAI Grok API key",
  anthropic_compatible: "Anthropic-compatible endpoint",
  openai_compatible: "OpenAI-compatible endpoint",
};

/** The provider (API family, price table, model ids) a credential speaks. */
export function credentialFamily(type: AiCredentialType): AiProviderName {
  if (type === "anthropic_compatible") return "anthropic";
  if (type === "openai_compatible") return "openai";
  return type;
}

/** The family a model id belongs to, from its name (task settings also carry the provider). */
export function modelFamily(model: string): AiProviderName | null {
  const m = model.trim().toLowerCase();
  if (/^(anthropic\.)?claude-/.test(m)) return "anthropic";
  if (/^(gpt-|o\d|chatgpt-|codex-)/.test(m)) return "openai";
  if (/^(models\/)?gemini-/.test(m)) return "gemini";
  if (/^grok-/.test(m)) return "xai";
  return null;
}

/** Per-task model mapping on one credential (task key → model id on that credential). */
export type CredentialModelMap = Partial<Record<AiTaskKey, string>>;

/** The tasks a credential maps models for in the admin form; `reader` follows `analysis`. */
export const MAPPED_TASK_KEYS = ["analysis", "generation", "review", "demo", "chat"] as const satisfies readonly AiTaskKey[];

/** 1 USD = 1,000,000 micros. */
export const MICROS_PER_USD = 1_000_000;

export function usdToMicros(usd: number): number {
  return Math.round(usd * MICROS_PER_USD);
}

export function microsToUsd(micros: number): number {
  return micros / MICROS_PER_USD;
}

/** "$12.34", "$0.0042" for tiny amounts. */
export function formatMicros(micros: number, opts: { precise?: boolean } = {}): string {
  const usd = micros / MICROS_PER_USD;
  const abs = Math.abs(usd);
  const digits = opts.precise || (abs > 0 && abs < 0.01) ? 4 : 2;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(usd);
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return String(n);
}

/** UTC month bucket used by the usage ledger. */
export function monthKey(d: Date = new Date()): string {
  return d.toISOString().slice(0, 7);
}
