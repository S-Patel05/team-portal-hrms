import "server-only";
import type { ChainCredential } from "../chain";
import { AnthropicProvider } from "./anthropic";
import { GeminiProvider } from "./gemini";
import { OpenAIProvider } from "./openai";
import { env } from "@/platform/env";
import { AiProviderError, type AiProvider } from "./types";

/** A compatible endpoint saved while the type was enabled stops (and is flagged) once the operator turns it off. */
function assertCompatibleEnabled() {
  if (env().AI_COMPATIBLE_ENDPOINTS !== true) throw new AiProviderError("Compatible endpoints are turned off on this server (AI_COMPATIBLE_ENDPOINTS).", false, undefined, "invalid_auth");
}

/**
 * The adapter for one chain credential, built inside the worker's `withSecret` callback (the key
 * never leaves it). SDK retries are off: the credential chain decides retry versus failover.
 */
export function providerForCredential(cred: Pick<ChainCredential, "type" | "baseUrl" | "authHeader">, key: string): AiProvider {
  switch (cred.type) {
    case "anthropic":
      return new AnthropicProvider({ apiKey: key, maxRetries: 0 });
    case "anthropic_compatible":
      if (!cred.baseUrl) throw new Error("Compatible endpoint without a base URL.");
      assertCompatibleEnabled();
      return new AnthropicProvider(cred.authHeader === "bearer" ? { authToken: key, baseURL: cred.baseUrl, maxRetries: 0 } : { apiKey: key, keyHeader: "x-api-key", baseURL: cred.baseUrl, maxRetries: 0 });
    case "openai":
      return new OpenAIProvider({ apiKey: key, maxRetries: 0 });
    case "openai_compatible":
      if (!cred.baseUrl) throw new Error("Compatible endpoint without a base URL.");
      assertCompatibleEnabled();
      return new OpenAIProvider({ apiKey: key, flavor: "compatible", baseURL: cred.baseUrl, maxRetries: 0 });
    case "xai":
      return new OpenAIProvider({ apiKey: key, flavor: "xai", maxRetries: 0 });
    case "gemini":
      return new GeminiProvider({ apiKey: key });
  }
}
