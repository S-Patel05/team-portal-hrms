# Payroll and salary slips

**Purpose:** run monthly payroll with checks, pay people (including across borders), and give each person their slips and proof of payment.
**Who uses it:** Super Admins run payroll; every employee sees their own pay under **My salary**.

Payroll, compensation and everyone's pay are **Super Admin only**. No grant can give them to a lower role. See [Roles and permissions](roles-and-permissions.md).

## Set up (once)

1. **Currencies** in **Settings** (`/settings`): the base currency and an optional payout currency. See [Time zones and currencies](time-zones-and-currencies.md).
2. **Payroll settings** (`/payroll/settings`): the catalogue of earnings and deductions a person's pay can use. Turning a line off keeps it on old slips.
3. **Compensation** (`/payroll/compensation`): each person's salary history, with a reason for every change (initial, raise, promotion, adjustment, correction).

## Run payroll

Open **Payroll** (`/payroll`) and start a run for the month. A run moves through these stages:

| Stage | What happens |
|---|---|
| Draft | Lines are built from compensation, loss-of-pay from unpaid leave, and manual earnings or deductions |
| In review | The preparer submits; someone who did not build or change the run must approve it (maker-checker) |
| Approved | Totals are locked |
| Funded, Disbursing | Money is sent; each transfer is recorded with its rail (bank transfer, wire, money transfer, cash, cheque...) |
| Reconciled | Recorded transfers match what each person should receive |
| Published | Salary slips are generated as PDFs and each person is notified |
| Closed | The run is final |

![Payroll run awaiting approval with totals per person and maker-checker status](../screenshots/payroll-run.png)

## Cross-border remittances (base to payout currency)

If your contract or base currency differs from the currency people are paid in (for example USD to another currency), set a **payout currency** in Settings. Then, for each transfer:

1. Record the amount **sent** in the base currency.
2. Record the amount actually **received** in the payout currency, and attach the **proof of transfer**.
3. The effective rate is derived from what was sent and received and stored with the transfer. History is never recomputed from a market rate.

![Cross-border remittance form recording amount sent, amount received, effective rate and proof of transfer](../screenshots/cross-border-remittance.png)

Money is stored as integer minor units with a currency code, never as floats.

## My salary (every employee)

**My salary** (`/my/salary`, shortcut `G P`) shows your published slips, what reached your bank and the proof of payment. You can confirm that you received the money or report a discrepancy.

![My salary page with a published salary slip and the amount received in the payout currency](../screenshots/my-salary-slip.png)

## Tips

- Slips are a frozen snapshot at publish time: later edits to compensation do not rewrite them.
- Legal names (not work names) appear on slips. See [People and org](people-and-org.md).
- Bank and payout details are stored encrypted in the vault. See [Security](security.md).
- The worker renders slip PDFs, so it must be running with `CHROME_PATH` set.
