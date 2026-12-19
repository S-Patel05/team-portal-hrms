/**
 * The provider SDKs read a few process-wide environment variables in their constructors (extra
 * headers merged into EVERY request, admin keys, log levels). The worker's environment is not an
 * admin decision, so a chain credential's client is built with those variables hidden: nothing
 * from the environment is sent to a provider or to an admin-configured endpoint. Construction is
 * synchronous, so hiding and restoring cannot interleave with another request.
 */
export const AMBIENT_SDK_ENV = [
  "ANTHROPIC_CUSTOM_HEADERS",
  "ANTHROPIC_LOG",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "OPENAI_CUSTOM_HEADERS",
  "OPENAI_LOG",
  "OPENAI_BASE_URL",
  "OPENAI_API_KEY",
  "OPENAI_ADMIN_KEY",
  "OPENAI_ORG_ID",
  "OPENAI_PROJECT_ID",
] as const;

export function withoutAmbientEnv<T>(build: () => T, names: readonly string[] = AMBIENT_SDK_ENV): T {
  const env = globalThis.process?.env;
  if (!env) return build();
  const saved: [string, string][] = [];
  for (const n of names) {
    const v = env[n];
    if (v !== undefined) {
      saved.push([n, v]);
      delete env[n];
    }
  }
  try {
    return build();
  } finally {
    for (const [n, v] of saved) env[n] = v;
  }
}
