# Security

**Purpose:** explain how Team Portal protects people's data, pay and client prices, and what operators must do.
**Who uses it:** operators, Super Admins and security reviewers.

## Built-in protections

- **Google-only sign-in, no open sign-up.** A person must exist in People. Workspace accounts must match `GOOGLE_WORKSPACE_DOMAIN`; personal accounts must be allowed by a Super Admin. Every sign-in decision is recorded. See [Google sign-in](google-sign-in.md).
- **Sessions follow status.** Deactivating someone deletes their sessions at once, and every request re-checks their status.
- **Server-side permissions.** Hidden menu items are a convenience; every action and query checks permissions on the server. Money (finance, payroll, compensation) can never be held below Super Admin. See [Roles and permissions](roles-and-permissions.md).
- **Vault envelope encryption.** AI keys, connector credentials and bank and payout details are encrypted per record with AES-256-GCM, bound to their row, and wrapped with an RSA public key. The web process can write secrets but never read them; only the worker holds the private key, and every decrypt is audited. Secrets are never returned to the browser after saving.
- **Pricing isolation.** Prices live in a separate `pricing` schema reachable only through a separate database role. Only `src/modules/pricing/**` may import the pricing client (an ESLint boundary rule). In production the app refuses to start if its role can use the pricing schema. Canary tests check that no price reaches exports, share links, reviewer views or AI prompts.
- **AI egress guard.** Stored prices and staff legal names are removed before any provider call.
- **Append-only records.** The audit log and the leave and finance ledgers are protected by database triggers; agreed (baselined) specifications are immutable.
- **Sandboxed demos** on a separate origin with a strict Content-Security-Policy.
- **Share links** are random tokens stored only as a hash, pinned to one version, with expiry, revocation and rate limits.
- **My space is private**, even from Super Admins and "View as".
- **Browser hardening.** Nonce-based Content-Security-Policy on every page, and HSTS in production.
- **Development email guard.** Outside production nothing is mailed unless you opt in per address.

## Operator checklist

- Keep env files out of git and out of Docker build contexts (both Dockerfiles refuse to build if an `.env*` file is present).
- Generate a strong `BETTER_AUTH_SECRET` (`openssl rand -base64 32`) and never set `DEV_LOGIN` in production.
- Give `VAULT_PRIVATE_KEYS` to the worker only, and keep an offline copy separate from backups.
- Use the two database roles (`pnpm db:roles`) and URL-safe role passwords.
- Serve over HTTPS only, with a proxy that overwrites `X-Forwarded-For`.
- Keep the storage bucket private.
- Review the audit log (`/admin/audit`) and connected devices (`/admin/devices`) regularly.

## Reporting a vulnerability

Please report vulnerabilities privately as described in [SECURITY.md](../../SECURITY.md). Do not open a public issue.
