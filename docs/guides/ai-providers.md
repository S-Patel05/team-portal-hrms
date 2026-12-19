# AI providers and the vault

**Purpose:** connect the Requirements Engine to the AI models you choose, with failover and spending limits.
**Who uses it:** Super Admins (under **Admin → AI and vault**, `/admin/ai`).

## Supported providers

| Provider | Where to get a key | Example default model |
|---|---|---|
| Anthropic (Claude) | console.anthropic.com | `claude-opus-5-5` (the `AI_DEFAULT_MODEL` default) |
| OpenAI | platform.openai.com | configurable |
| Google Gemini | aistudio.google.com | configurable |
| xAI Grok | console.x.ai | configurable |

API keys only: there is no OAuth or account linking with providers. With `AI_COMPATIBLE_ENDPOINTS=1` an admin can also add an "OpenAI-compatible" or "Anthropic-compatible" credential with a custom base URL (for a corporate proxy); it is off by default.

## Step by step

1. Sign in as a Super Admin and open **AI and vault → Providers and models**.
2. Choose **Add an API key**, pick the provider, name the key and paste it. The key is encrypted in the browser-facing web process with the vault **public** key. Only the worker holds the private key, and after saving you only ever see the last four characters.
3. **Order the keys.** Every AI call tries the keys in order and fails over to the next when a key is rate limited, overloaded, out of credit or unreachable.
4. **Models per task.** Map a model to each task (for example a stronger model for writing specs, a cheaper one for checks).
5. **Budgets.** Set a monthly cap per key and a monthly budget (in USD). When a cap is reached the chain moves on.
6. **Test** the chain to make sure each key works.
7. Set `AI_PROVIDER` to `anthropic`, `openai`, `gemini` or `xai` (any of them turns on the whole chain) and restart the web app and the worker.

![AI providers settings with an ordered chain of API keys and per-task model mapping](../screenshots/settings-ai-providers.png)

## Offline mode

With `AI_PROVIDER=fake` (the default) no key is needed. Every engine step, proposal and demo completes with deterministic simulated output. CI and the demo seed run this way.

## Vault encryption

Secrets (AI keys, connector credentials, bank and payout details) use envelope encryption:

- each record gets its own AES-256-GCM key, bound to its row with additional authenticated data so a ciphertext cannot be moved to another row;
- that key is wrapped with an RSA public key (`VAULT_PUBLIC_KEYS`, map of key id to key; current id `VAULT_KEY_ID`);
- only the worker holds `VAULT_PRIVATE_KEYS`, and every decrypt writes an audit entry first.

Generate keys with `pnpm keys:dev` (`--write` puts a development pair into `.env.local`). Keep an offline copy of production keys separate from your backups: without them, stored secrets cannot be decrypted.

## Privacy

An egress guard runs before every provider call so stored prices and staff legal names never reach a provider. Usage and cost are recorded per call.
