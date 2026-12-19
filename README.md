# Team Portal: open-source HRMS and employee portal with attendance, leave, payroll, team chat and an AI requirements engine (self-hosted, Next.js)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/umer-jahangier/team-portal-hrms/actions/workflows/ci.yml/badge.svg)](https://github.com/umer-jahangier/team-portal-hrms/actions/workflows/ci.yml)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-black?logo=next.js)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![PostgreSQL 18](https://img.shields.io/badge/PostgreSQL-18-4169e1?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

**Team Portal** is a free, open-source, self-hosted operations portal for small and distributed companies. Employees run their workday in it: attendance, status, action items, end-of-day reports, leave, team chat and their own salary slips. Managers and admins run people, payroll and finance in the same place. An AI Requirements Engine turns client conversations and files into versioned specifications, tiered proposals and interactive demos you can share with clients.

![Team Portal home dashboard showing the day's summary, items that need attention and who on the team is working now](docs/screenshots/home-dashboard.png)

## Contents

- [Why Team Portal](#why-team-portal)
- [Features](#features)
- [Who is it for](#who-is-it-for)
- [Quick start](#quick-start)
- [Documentation](#documentation)
- [Tech stack](#tech-stack)
- [FAQ](#faq)
- [Contributing](#contributing)
- [License](#license)

## Why Team Portal

- **One tool instead of five.** Attendance, leave, task tracking, daily reports, chat, payroll and bookkeeping share one sign-in, one people directory and one permission model.
- **Built for teams across time zones.** Every hour, shift and leave day is calculated in each person's own IANA time zone, and the top bar shows the clocks your company cares about.
- **Cross-border payroll done honestly.** Pay in a base currency, record what actually arrived in the payout currency, keep the real rate and the proof of transfer. Money is stored as integer minor units, never floats.
- **Private by design.** Salaries are visible only to top management and the person paid. Proposal prices live in a separate database schema behind a separate database role. Secrets are envelope-encrypted, and only the background worker can decrypt them.
- **AI that you control.** Bring your own Anthropic, OpenAI, Google Gemini or xAI keys, order them as a failover chain and cap the spend. Or run fully offline with the built-in simulated provider.
- **Yours to run and change.** MIT licensed. Deploy it on one server with Docker Compose or on Vercel with managed Postgres. Rename it with one variable.

## Features

### Home, launch hub and guided tour

Home opens on your role's day: what needs you first, then your team right now. A single **Today** control in the top bar handles clocking in or out, breaks and your status. On a new installation, the **Launch** hub (`/setup`) walks an admin through company details, a roster import, leave policies and the first sign-in welcome. A guided tour introduces each area to new people, and you can replay it at any time from Help.

![Launch hub checklist for a new installation with company details, roster import and leave policy steps](docs/screenshots/launch-hub-setup.png)

![Guided tour coach mark pointing at the sidebar on first sign-in](docs/screenshots/guided-tour.png)

### Attendance and presence

People clock in and out, take breaks and fix a day with a correction request. Shifts, timesheets, late and missing days are calculated in each person's own time zone, so a team split across continents gets correct hours without spreadsheets. Presence statuses (Available, In a meeting, Focus, on a break, on leave) with "clear after" timers let everyone see who can be reached, and **Working now** shows who is on across every office.

![Attendance page with the clock-in button, today's breaks and the week at a glance](docs/screenshots/attendance-clock-in.png)

![Working now view listing who is online in each office time zone with their current status](docs/screenshots/presence-working-now.png)

### Action items and end-of-day reports

**My work** keeps your action items and the ones you gave others, ordered by due date, with quick capture and keyboard triage. End-of-day reports are prefilled from the day's work, carry blockers to team leads, and send reminders to anyone who has not reported, so a manager reads one page instead of chasing updates.

![My work list of action items grouped by due date with assignees](docs/screenshots/action-items-tasks.png)

![End-of-day report form prefilled with today's completed items, next steps and blockers](docs/screenshots/eod-report.png)

### Leave management

Leave balances, accrual policies, holiday calendars and a team calendar of who is away. Before you submit, a live check shows the working days counted, the notice given and your balance afterwards. Approvals follow a chain with delegation, so requests never stall when a lead is away.

![Leave request form showing days counted, notice and the balance after the request](docs/screenshots/leave-request.png)

![Leave approvals queue for a team lead with approve and reject actions](docs/screenshots/leave-approvals.png)

### Payroll, salary slips and cross-border remittances

Compensation history, payroll runs with maker-checker approval, and PDF salary slips in the base currency. Each person sees their own slips, what reached their bank and the proof of payment under **My salary**. For distributed teams, record each transfer from the base currency to a payout currency with the rate actually received and proof of transfer, so payroll reconciles to the bank and never to a guessed market rate.

![My salary page with a published salary slip and the amount received in the payout currency](docs/screenshots/my-salary-slip.png)

![Payroll run awaiting approval with totals per person and maker-checker status](docs/screenshots/payroll-run.png)

![Cross-border remittance form recording amount sent, amount received, effective rate and proof of transfer](docs/screenshots/cross-border-remittance.png)

### Finance and expenses

Accounts and balances, expenses, invoices and payments, retainers with automatic invoices, bills, recurring costs, bank statement import and reconciliation. Reports cover cash flow, profit and loss, revenue by client, payroll trend, runway and budgets, with Excel or CSV export. A small company gets its books and its payroll in the same system, visible only to top management.

![Finance overview with cash position, runway and monthly profit and loss](docs/screenshots/finance-overview.png)

![Expenses list with categories, receipts and approval status](docs/screenshots/expenses.png)

### Team chat, notifications and My space

Chat with direct messages, project conversations, mentions and reactions. The **Inbox** collects requests to decide, mentions and updates, with realtime updates, desktop notifications and optional Web Push. **My space** holds private to-dos, notes and reminders ("every Monday 9am") that nobody else, not even an admin, can open.

![Team chat conversation with mentions and reactions](docs/screenshots/team-chat.png)

![Inbox of approvals, mentions and updates that need attention](docs/screenshots/notifications-inbox.png)

![My space with private to-dos, notes and reminders](docs/screenshots/my-space.png)

### People, teams and org chart

People records, teams, an org chart, onboarding and offboarding checklists and documents. People can work under a client-facing work name while payroll and HR documents use their legal name. Access and roles support per-person grants and denies, a read-only "View as", and an append-only audit log.

![People directory with search, teams and roles](docs/screenshots/people-directory.png)

![Org chart showing reporting lines across teams](docs/screenshots/org-chart.png)

### AI Requirements Engine

Clients and projects collect sources: chat, uploaded files (PDF, images, DOCX, XLSX, transcripts) and connected systems. Engine runs produce versioned, structured specifications with requirements, user stories, acceptance criteria, risks and open questions. Comments, baselines, redline diffs and change requests make scope drift visible. Tiered proposals keep prices visible only to authorised roles, interactive HTML demos run on a sandboxed origin, and PDF/DOCX exports and version-pinned share links with client acknowledgements close the loop.

![Requirements engine chat gathering client requirements for a project](docs/screenshots/requirements-engine-chat.png)

![Specification editor with structured requirement, user story and acceptance criteria blocks](docs/screenshots/spec-editor.png)

![Redline diff between two specification versions](docs/screenshots/spec-versions-diff.png)

![Proposal builder with three pricing tiers and scope per tier](docs/screenshots/proposal-builder.png)

![Client share link page for a version-pinned demo with an acknowledgement form](docs/screenshots/demo-share-link.png)

### Settings: time zones, currencies and AI providers

Your company name, logo, domain, time zones and currencies are configuration, not code. Choose the IANA zones your offices work in and the base and payout currencies. Super Admins add AI keys to the encrypted vault, order them as a failover chain, map a model per task and set monthly budgets.

![Company settings with office time zones and base and payout currency](docs/screenshots/settings-time-zones.png)

![AI providers settings with an ordered chain of API keys and per-task model mapping](docs/screenshots/settings-ai-providers.png)

### Keyboard-first, dark mode, mobile and a Chrome extension

A ⌘K / Ctrl+K command palette and remappable shortcuts (`G H` for Home, `C L` to request leave, `S I` to clock in) work everywhere. Light and dark themes, a responsive layout for phones, and a Manifest V3 Chrome extension that brings the clock, status, action items, EOD, leave, approvals and notifications to the browser toolbar.

![Keyboard shortcuts settings with default bindings and remapping](docs/screenshots/keyboard-shortcuts.png)

![Command palette searching pages and actions](docs/screenshots/command-palette.png)

![Chrome extension side panel with clock-in, status and today's action items](docs/screenshots/chrome-extension.png)

![Home dashboard in dark mode](docs/screenshots/dark-mode.png)

![Team Portal on a phone-sized screen](docs/screenshots/mobile-view.png)

## Who is it for

| Good fit | Probably not a fit |
|---|---|
| Small and mid-size companies (roughly 5 to 200 people) that want attendance, leave, payroll and daily reporting in one place | Enterprises that need statutory payroll tax filing for a specific country out of the box |
| Distributed teams across time zones, including a head office in one country and staff in another | Teams that need sign-in with a provider other than Google today |
| Agencies and software studios that also turn client requirements into specs, proposals and demos | Companies that want a hosted SaaS with no servers to run |
| Teams that want to self-host their HR data and own their AI keys | |

Compared with spreadsheets plus separate chat, HR and invoicing tools, Team Portal keeps one record of each person and one permission model across all of them. Compared with hosted HRMS products, you run it yourself, keep the data, and can change the code.

## Quick start

Prerequisites: Node 24 or newer, pnpm 11, Docker, and Google Chrome (for PDF rendering in development).

```bash
# 1. Postgres 18 on port 5433 (tests refuse localhost:5432)
docker run -d --name portal-postgres -p 5433:5432 \
  -e POSTGRES_USER=kw -e POSTGRES_PASSWORD=kw postgres:18

# 2. Install and configure
pnpm install
cp .env.example .env.local      # set DATABASE_URL and PRICING_DATABASE_URL, e.g. postgres://kw:kw@localhost:5433/portal_dev
pnpm keys:dev --write           # writes a development vault key pair into .env.local

# 3. Database
pnpm db:create
pnpm db:migrate
pnpm db:seed                    # fictional "Example Co" demo data

# 4. Run (two terminals)
pnpm dev                        # http://localhost:3000
pnpm worker                     # background jobs: engine runs, exports, slips, emails, reminders
```

With `DEV_LOGIN=1` and `AI_PROVIDER=fake` (the defaults in `.env.example`) you need no Google project and no AI key: `/sign-in` lists the demo people so you can try every role. Full walkthrough: [Getting started](docs/guides/getting-started.md).

For production, start from [Production setup](docs/guides/production-setup.md) and [Deployment](docs/guides/deployment.md).

## Documentation

**Set up and run**

- [Getting started (local development)](docs/guides/getting-started.md)
- [Production setup and first sign-in](docs/guides/production-setup.md)
- [Google sign-in](docs/guides/google-sign-in.md)
- [Deployment: Docker Compose, VPS, Vercel + Neon, backups](docs/guides/deployment.md)
- [Email: SMTP, Gmail app password, Resend](docs/guides/email.md)
- [AI providers and the vault](docs/guides/ai-providers.md)
- [Time zones and currencies](docs/guides/time-zones-and-currencies.md)
- [Security](docs/guides/security.md)
- [Troubleshooting](docs/guides/troubleshooting.md)

**Use it**

- [Roles and permissions](docs/guides/roles-and-permissions.md)
- [Attendance and presence](docs/guides/attendance-and-presence.md)
- [Tasks and action items](docs/guides/tasks-and-action-items.md)
- [End-of-day reports](docs/guides/eod-reports.md)
- [Leave](docs/guides/leave.md)
- [Payroll and salary slips](docs/guides/payroll-and-salary-slips.md)
- [Finance and expenses](docs/guides/finance-and-expenses.md)
- [Team chat and notifications](docs/guides/team-chat-and-notifications.md)
- [My space](docs/guides/my-space.md)
- [People and org chart](docs/guides/people-and-org.md)
- [Requirements engine](docs/guides/requirements-engine.md)
- [Keyboard shortcuts and command palette](docs/guides/keyboard-shortcuts-and-command-palette.md)
- [Chrome extension](docs/guides/chrome-extension.md)

**Reference**

- [Configuration reference (every environment variable)](docs/configuration.md)
- [Architecture](docs/architecture.md) · [Deployment reference](docs/deployment.md) · [Design system](DESIGN.md)
- [FAQ](docs/FAQ.md) · [Changelog](CHANGELOG.md) · [llms.txt](llms.txt)

## Tech stack

Next.js 16 (App Router, React 19, Turbopack) · TypeScript (strict) · Tailwind CSS 4 + shadcn/ui · PostgreSQL 18 + Drizzle ORM · Better Auth (Google sign-in) · pg-boss background worker · date-fns + @date-fns/tz · integer minor-unit money with Dinero.js · Tiptap editor · puppeteer-core + Chromium + Paged.js for PDF · `docx` for Word · Anthropic, OpenAI and Google GenAI SDKs · Vitest. The Chrome extension is a WXT + React package in `extension/`.

## FAQ

**Is Team Portal free?**
Yes. It is open source under the MIT license. You can use it commercially, modify it and run it for your company at no cost. You pay only for your own hosting and any AI provider usage.

**Can I self-host it?**
Yes, self-hosting is the only way to run it. Use Docker Compose on a single server or VPS, or deploy the web app to Vercel with a managed Postgres such as Neon and run the worker on a small always-on host. See [Deployment](docs/guides/deployment.md).

**Which AI providers does it support?**
Anthropic (Claude), OpenAI, Google Gemini and xAI Grok, using your own API keys. Keys form an ordered chain with automatic failover. With `AI_PROVIDER=fake` the engine runs offline with simulated output and needs no key. See [AI providers](docs/guides/ai-providers.md).

**Do I need the AI features to use the HR side?**
No. Attendance, leave, payroll, finance, chat and the rest work without any AI key.

**Does it support multiple time zones and currencies?**
Yes. Each person has their own IANA time zone, and attendance, leave and reports are calculated in it. Your company chooses its office zones and a base currency, plus an optional payout currency for cross-border payroll with recorded exchange rates. See [Time zones and currencies](docs/guides/time-zones-and-currencies.md).

**How do I deploy it with Docker?**
Create an env file outside the repository, then run `docker compose --env-file /etc/portal/portal.env up -d --build`. The stack includes Postgres, MinIO storage, a migration job, the web app and the worker. Put Caddy or Traefik in front for TLS.

**How do I deploy it on Vercel?**
Deploy the Next.js app to Vercel, point the database variables at Neon (or any Postgres), use S3 or Cloudflare R2 for storage, and run `pnpm worker` on a container or small VM, because the worker is a long-running process.

**How are salaries and proposal prices kept private?**
Payroll, finance and compensation are limited to Super Admins in the service layer, and no grant can give them to a lower role. Everyone else sees only their own pay. Proposal prices live in a separate `pricing` schema reachable only through a separate database role, and tests check that no price reaches exports, share links or AI prompts.

**Is Google sign-in required?**
Yes. Sign-in is Google only (Google Workspace accounts on your domain, plus personal Google addresses an admin allows for a specific person). There is no open sign-up. For local development, `DEV_LOGIN=1` lets you sign in as the demo people without Google.

**Can I rename it and use my own branding?**
Yes. Set `APP_NAME` for the product name, then set your company name, logo, brand kit, domain, zones and currencies in Settings.

More answers in the [FAQ](docs/FAQ.md).

## Contributing

Contributions are welcome: bug reports, documentation, translations of copy, and features. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of conduct](CODE_OF_CONDUCT.md), then open an issue or a pull request. Before you push, run:

```bash
pnpm typecheck && pnpm lint && pnpm test
```

Please report security vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). The bundled fonts (Geist and Bricolage Grotesque) are under the SIL Open Font License; see `public/fonts/`.

Team Portal is an open-source HRMS, HR software and employee management system for small businesses and remote teams: attendance tracking, time and leave management, payroll with salary slips, expense tracking, team chat and an AI requirements and proposal engine, all self-hosted on Next.js and PostgreSQL.
