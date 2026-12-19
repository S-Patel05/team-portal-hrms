# Roles and permissions

**Purpose:** decide who can see and do what.
**Who uses it:** Super Admins and Admins (under **Admin → Access and roles**, `/admin/access`).

## The five roles

The default role matrix is defined in code in `src/platform/authz/permissions.ts`. Per-person grants and denies are stored in the database and audited.

| Role | What it allows |
|---|---|
| **Super Admin** | Everything, including company money and payroll. The only role that records expenses, runs payroll and sees everyone's pay. Can give any permission to anyone. The first Super Admin is the **Owner**. |
| **Admin** | Add and edit people, teams and their roles. Set leave policies, holidays and company settings. Read the audit log and run clients and projects. |
| **Manager** | Approve leave and timesheets for everyone. Run clients, projects, proposals and agreed specifications. See prices and share documents with clients. |
| **Team Lead** | Approve leave and timesheets for their team. See their team's attendance and end-of-day reports. Give action items to people in their team. |
| **Employee** | Clock in, ask for leave and write end-of-day reports. See their own salary and slips in My salary. Work on their own tasks and the projects they are on. |

Sidebar items a role cannot use are **hidden**, not disabled. Hiding is a convenience only: every permission is checked again on the server.

## Scopes, grants and denies

Each permission has a scope: **self**, **team** or **company**. On a person's access page you can add a grant (for example `pricing.view` for a senior employee) or a deny (remove something their role would normally have). Every change is written to the audit log (`/admin/audit`).

## Rules enforced in the service layer

- **Money is top management only.** Finance, expenses, payroll administration and compensation can never be held below Super Admin, even through a grant. Everyone else sees only their own pay.
- **Pricing is separate.** `pricing.view` is held by Managers and Super Admins by default. Sharing prices outside the company (`pricing.share_external`) is grant-only for everyone.
- **"View as" is read-only** and capped at the viewer's own access. Use it to check what a person sees.
- **No escalation.** You can only manage roles strictly below your own, and the last Super Admin cannot be removed.
- **The Owner** is the only one who can demote, deactivate or change the access of another Super Admin.

## Tips

- Give a lead a team before you expect them to approve anything: team-scoped permissions follow team membership.
- Review the audit log after onboarding a new admin.
