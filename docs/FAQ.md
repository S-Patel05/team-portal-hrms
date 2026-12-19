# Team Portal FAQ

Direct answers about Team Portal, the open-source, self-hosted HRMS and employee portal.

## General

### What is Team Portal?
Team Portal is an open-source operations portal for small and distributed companies. It covers attendance, presence, action items, end-of-day reports, leave, team chat, payroll with salary slips, finance and expenses, and an AI Requirements Engine that turns client inputs into versioned specifications, proposals and demos.

### Is Team Portal free?
Yes. It is free and open source under the MIT license, including for commercial use. You pay only for your own hosting and any AI provider usage.

### Who is it for?
Companies of roughly 5 to 200 people, especially teams spread across countries and time zones, and agencies or software studios that also write specs and proposals for clients.

### Can I rename it?
Yes. Set `APP_NAME` for the product name. Company name, legal name, logo, brand kit, domain, time zones and currencies are set in the app under Settings.

## Hosting and setup

### Can I self-host it?
Yes. Team Portal is self-hosted only. Run it on one server or VPS with Docker Compose, or deploy the web app to Vercel with managed Postgres and run the worker on a small always-on host. See the [deployment guide](guides/deployment.md).

### What do I need to run it?
Node.js 24+, PostgreSQL 18, private S3-compatible storage (S3, Cloudflare R2 or MinIO) in production, Chromium for PDFs, and a Google OAuth client for sign-in.

### How do I deploy on Docker?
Put your variables in an env file outside the repository and run `docker compose --env-file /etc/portal/portal.env up -d --build`. Then run the production setup once and put Caddy or Traefik in front for TLS.

### How do I deploy on Vercel?
Deploy the Next.js app to Vercel, use Neon or another Postgres, use S3 or R2 for storage, and run `pnpm worker` on a container or VM. The worker is a long-running process and cannot run as a serverless function.

### How do I try it without setting anything up?
Run it locally with the fictional demo seed (`pnpm db:seed`), `DEV_LOGIN=1` and `AI_PROVIDER=fake`. No Google project or AI key is needed. See [Getting started](guides/getting-started.md).

### Does production include demo data?
No. Production starts empty. `pnpm db:setup:production` creates only your organisation, its first Super Admins and standard configuration, and it refuses a database that contains demo data.

## Sign-in and access

### Is Google sign-in required?
Yes, sign-in is Google only. Google Workspace accounts on your domain can sign in when they exist in People; personal Google addresses can sign in when a Super Admin allows that exact address for a person. `DEV_LOGIN=1` bypasses Google in local development only.

### Is there open sign-up?
No. A person must be added to People by an admin before they can sign in.

### What roles are there?
Super Admin, Admin, Manager, Team Lead and Employee, with per-person grants and denies. See [Roles and permissions](guides/roles-and-permissions.md).

## Pay, money and privacy

### How are salaries kept private?
Payroll, compensation and finance can only be held by Super Admins; the rule is enforced in the service layer and no grant can give it to a lower role. Every other person sees only their own pay under My salary.

### How are proposal prices kept private?
Prices live in a separate `pricing` database schema, reachable only through a separate database role and a single code module. Only roles with `pricing.view` see them, and automated canary tests check that no price reaches exports, share links, reviewer views or AI prompts.

### Does it support multiple currencies?
Yes. You set a base currency (default USD) and an optional payout currency. For cross-border payroll you record the amount sent, the amount actually received and the proof of transfer, and the effective rate is stored. Money is stored as integer minor units, never floats.

### Does it calculate taxes?
No country-specific statutory tax engine is included. Deductions are configured as lines in the earnings and deductions catalogue.

### Does it support multiple time zones?
Yes. Each person has their own IANA time zone, and the company chooses its office zones and a default zone. Attendance days, reminders and reports are calculated in each person's zone. See [Time zones and currencies](guides/time-zones-and-currencies.md).

## AI

### Which AI providers are supported?
Anthropic (Claude), OpenAI, Google Gemini and xAI Grok, with your own API keys. Keys are ordered in a failover chain with monthly caps and budgets. OpenAI- or Anthropic-compatible endpoints can be enabled with `AI_COMPATIBLE_ENDPOINTS=1`.

### Can I use it without AI?
Yes. All HR, payroll and finance features work without AI. With `AI_PROVIDER=fake` the Requirements Engine produces simulated output offline.

### Where are AI keys stored?
In the encrypted vault, not in environment variables. The web app can encrypt keys but only the worker can decrypt them, and every decrypt is audited.

### Is my data sent to AI providers?
Only for Requirements Engine tasks, and only to the providers you configure. An egress guard removes stored prices and staff legal names before every call.

## Other

### Is there a mobile app?
The web app is responsive and works on phones. There is also a Chrome extension for the clock, status, tasks, EOD, leave, approvals and notifications.

### Does it send email?
Yes, through SMTP (including Gmail with an app password) or Resend. See [Email](guides/email.md).

### How do I contribute?
Read [CONTRIBUTING.md](../CONTRIBUTING.md), open an issue or pull request, and run `pnpm typecheck && pnpm lint && pnpm test` first.

### How do I report a security issue?
Privately, as described in [SECURITY.md](../SECURITY.md).
