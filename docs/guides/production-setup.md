# Production setup and first sign-in

**Purpose:** take a fresh, empty production database to a working company with its first Super Admins.
**Who uses it:** the person installing Team Portal for a company (usually the Owner or an IT admin).

Production starts **clean**. `pnpm db:seed` loads the fictional demo and must never run against production.

## 1. Set the environment

Create an env file outside the repository (for example `/etc/portal/portal.env`, mode `600`). At minimum set:

- `APP_NAME` (optional, default `Team Portal`), `APP_URL` and `BETTER_AUTH_URL` (the same origin), `DEMO_ORIGIN` (a different hostname)
- `DATABASE_URL`, `PRICING_DATABASE_URL`
- `BETTER_AUTH_SECRET` (`openssl rand -base64 32`)
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_WORKSPACE_DOMAIN` (see [Google sign-in](google-sign-in.md))
- `VAULT_KEY_ID`, `VAULT_PUBLIC_KEYS`, `VAULT_PRIVATE_KEYS` (generate a pair with `pnpm keys:dev` on a trusted machine; the private keys go to the worker only)
- email settings (see [Email](email.md)) and storage settings (`STORAGE_DRIVER=s3` and the `S3_*` variables)

Leave `DEV_LOGIN` unset. Every variable is described in the [configuration reference](../configuration.md).

## 2. Migrate

```bash
pnpm db:migrate
```

With Docker Compose the `migrate` service does this (and creates the database roles) before `web` and `worker` start. See [Deployment](deployment.md).

## 3. Create the organisation and its first accounts

```bash
SETUP_ORG_NAME="Example Co" \
SETUP_ORG_DOMAIN=example.com \
SETUP_OWNER_EMAIL=owner@example.com \
SETUP_OWNER_NAME="Alex Rivera" \
SETUP_SUPERADMIN_EMAILS="Sam Lee <sam@example.com>" \
pnpm db:setup:production
```

| Variable | Required | Meaning |
|---|---|---|
| `SETUP_ORG_NAME` | yes | Company name shown in the app, emails and documents |
| `SETUP_ORG_LEGAL_NAME` | no | Legal entity name for documents (defaults to `SETUP_ORG_NAME`) |
| `SETUP_ORG_DOMAIN` | yes | Google Workspace domain; set `GOOGLE_WORKSPACE_DOMAIN` to the same value |
| `SETUP_OWNER_EMAIL` | yes | Work email of the Owner, the first Super Admin (`EMP-001`) |
| `SETUP_OWNER_NAME` | yes | The Owner's name as shown in the app |
| `SETUP_OWNER_LEGAL_NAME` | no | Legal name for slips and contracts when it differs |
| `SETUP_OWNER_TITLE` | no | Job title (default `Owner`) |
| `SETUP_SUPERADMIN_EMAILS` | no | More Super Admins as `Name <email>, Name <email>` |
| `SETUP_TIME_ZONES` | no | The company's time zones, comma-separated IANA ids (`Europe/London, America/New_York`); the first is the company default. Unset: UTC, and the Launch hub asks you to choose. The older `SETUP_TIMEZONE` (one zone) and `SETUP_SECOND_TIMEZONE` (an extra zone) are still read |
| `SETUP_HOLIDAY_CALENDARS` | no | Built-in sample holiday calendars: `US` (default), `PK`, `US,PK` or `none` |
| `SETUP_BASE_CURRENCY` | no | Base (contract) currency, default `USD` |
| `SETUP_PAYOUT_CURRENCY` | no | Payout currency for cross-border payroll (e.g. `INR`); leave unset when staff are paid in the base currency |

The command is idempotent (a second run changes nothing and never overwrites edits made in the app), fails with a clear message when a required value is missing, and refuses a database that already contains demo data. It creates leave types, settings, the chart of accounts, standard checklists, the AI price table and the listed accounts. It creates no demo people, payroll or clients.

**Fallback:** if a database was set up without this command, `BOOTSTRAP_SUPER_ADMIN_EMAILS` (comma-separated; the first address becomes the Owner) lets the first Google sign-in of each listed Workspace address create a Super Admin. Each address works once and the Owner must sign in first. Remove the variable afterwards.

## 4. First sign-in

Sign in with Google as the Owner, then as each other Super Admin.

## 5. Launch hub

Open **Launch the portal** (`/setup`). It lists what a new company needs, in order:

1. Company profile, logo, time zones, currencies and work week
2. Brand and legal kit
3. Work schedule and shifts
4. Holidays
5. Leave policies (review the standard types created by setup)
6. Teams and team types
7. Add your people (one by one, or **Import a roster** from CSV at `/setup/import`)
8. Payroll settings and salaries
9. Finance accounts and opening balances
10. AI keys
11. Email sending
12. Google sign-in check
13. The Chrome extension
14. Invite your team and go live

![Launch hub checklist with each setup step and its status](../screenshots/launch-hub-setup.png)

When people sign in for the first time they see **Welcome steps** (`/welcome`) and a guided tour, which they can replay from Help ("Take the tour").

![Guided tour introducing the sidebar and the Today control](../screenshots/guided-tour.png)

## Tips

- The Owner manages the other Super Admins: any Super Admin can promote someone, but only the Owner can demote, deactivate or change the access of a Super Admin. Ownership moves only when the Owner transfers it.
- People can only sign in once they exist in People. Add them before you announce the portal.
