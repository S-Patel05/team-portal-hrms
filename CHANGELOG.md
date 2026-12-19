# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.0] - 2026-11-26

First open-source release.

### Added

- **Everyday work:** Home with a role-aware day view, the Today control (clock, breaks, status), attendance with shifts, timesheets and correction requests, presence statuses with "clear after", Working now across offices, action items, end-of-day reports with prefill and reminders, leave with balances, accruals, holiday calendars, live pre-submit checks and approval chains with delegation.
- **Communication:** team and project chat with mentions and reactions, an Inbox of approvals, mentions and updates with realtime updates, desktop notifications and optional Web Push, and private My space to-dos, notes and natural-language reminders.
- **People and company:** people records with legal and work names, teams, org chart, onboarding and offboarding checklists, roster import, roles with per-person grants and denies, read-only "View as", an append-only audit log, company settings and brand kit, the Launch hub and guided tours.
- **Payroll and finance (Super Admin only):** compensation history, maker-checker payroll runs, PDF salary slips, cross-border remittances from a base to a payout currency with recorded rates and proof of transfer, My salary for every employee, accounts, transactions with bank statement import and reconciliation, expenses, invoices, retainers, bills, recurring costs and reports with Excel and CSV export.
- **AI Requirements Engine:** clients and projects with sources (PDF, images, DOCX, XLSX, transcripts) and read-only connected systems, Ask AI, analysis, structured versioned specifications with comments, reviews, baselines, redline comparison, change requests, requirement map and history, tiered proposals with isolated pricing, sandboxed interactive demos, PDF and DOCX exports and version-pinned share links with acknowledgements.
- **AI providers:** Anthropic, OpenAI, Google Gemini and xAI Grok keys in an encrypted vault, ordered as a failover chain with per-task models, monthly caps and budgets; an offline `fake` provider.
- **Productivity:** ⌘K command palette, remappable keyboard shortcuts, light and dark themes, responsive layout, and a Manifest V3 Chrome extension.
- **Operations:** env-driven production setup (`pnpm db:setup:production`), Docker Compose stack with Postgres, MinIO, migrations, web and worker, Vercel + Neon support, configurable product name (`APP_NAME`), and a fictional "Example Co" demo seed.
- **Documentation:** README, feature and setup guides under `docs/guides/`, FAQ, `llms.txt` and `CITATION.cff`.

[Unreleased]: https://github.com/umer-jahangier/team-portal-hrms/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/umer-jahangier/team-portal-hrms/releases/tag/v1.0.0
