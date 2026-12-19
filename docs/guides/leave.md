# Leave

**Purpose:** request, approve and track time off with correct balances and holidays.
**Who uses it:** everyone requests leave; Team Leads and Managers approve; Admins set policies and holidays.

## Request leave

1. Press `C L` anywhere, or open **Leave** (`/leave`).
2. Pick the leave type and dates. Before you submit, a live check shows the working days counted (weekends and holidays excluded), the notice you are giving and your **balance after** the request.
3. Submit. Your approver is notified.

![Leave request form showing days counted, notice and the balance after the request](../screenshots/leave-request.png)

You can follow the request at `/leave/requests/<id>` and see your full history in the **ledger** (`/leave/ledger`).

## Approve leave

Team Leads approve for their team and Managers for everyone, from the Inbox, **Approvals** (`/approvals`) or the team view (`/leave/team`). On an open request, `A` approves and `D` rejects. Approval chains support delegation, so requests keep moving when an approver is away.

![Leave approvals queue for a team lead with approve and reject actions](../screenshots/leave-approvals.png)

## Calendar and holidays

**Holidays and calendar** (`/leave/calendar`) shows who is away and the public holidays on your calendars.

## Policies (Admins)

- **Leave policies** (`/settings/leave`): leave types, accrual rules and notice. Production setup creates standard types marked "review before launch".
- **Balances** (`/settings/leave/balances`): view and adjust each person's balance; adjustments are recorded in the append-only ledger.
- **Holidays** (`/settings/leave/holidays`): holiday calendars per country. `SETUP_HOLIDAY_CALENDARS` can load built-in sample calendars at setup.

## Tips

- Approved leave sets the person's status to On leave automatically.
- Ledgers are append-only (enforced by database triggers): correct a mistake with an adjustment, not an edit.
