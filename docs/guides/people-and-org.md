# People, teams and org chart

**Purpose:** keep one record of each person and the structure of the company.
**Who uses it:** Admins and Super Admins manage people; everyone can find colleagues.

## Add people

1. Open **People** (`/people`) and choose **Add a person** (`/people/new`), or import a whole roster from CSV with **Import a roster** (`/setup/import`).
2. Set the work email (on your Google Workspace domain), role, team, manager, start date and **time zone**.
3. For someone who signs in with a personal Google account, a Super Admin allows that exact address on their record. See [Google sign-in](google-sign-in.md).

A person can sign in only after their record exists.

## Legal names and work names

People can work under a client-facing **work name** while payroll and HR documents use their **legal name**. Legal names are kept out of AI prompts by the egress guard.

## Teams, directory and org chart

- **Teams** (`/teams`): create teams and team types, and choose each team's lead.
- **Directory** (`/directory`, shortcut `G F`): find a colleague and see their local time and status.
- **Org chart** (`/org-chart`): reporting lines across teams. Use the arrow keys to move between people and open or close branches.

![People directory with search, teams and roles](../screenshots/people-directory.png)

![Org chart showing reporting lines across teams](../screenshots/org-chart.png)

## Onboarding and offboarding

**Checklists** (`/people/checklists`) hold standard onboarding and offboarding steps; production setup creates sensible defaults. Documents for each person are kept on their record.

Deactivating a person ends their sessions immediately.

## Access and audit

- **Access and roles** (`/admin/access`): roles plus per-person grants and denies. See [Roles and permissions](roles-and-permissions.md).
- **Audit log** (`/admin/audit`): an append-only record of sensitive reads and changes.
