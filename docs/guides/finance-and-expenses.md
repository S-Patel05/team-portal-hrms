# Finance and expenses

**Purpose:** keep a small company's books next to its payroll: cash, expenses, invoices, bills and reports.
**Who uses it:** Super Admins (finance is top management only).

## Overview

**Finance** (`/finance`, shortcut `G B`) opens on your cash position and the latest reports.

![Finance overview with cash position, runway and monthly profit and loss](../screenshots/finance-overview.png)

## Areas

| Area | Route | What you do there |
|---|---|---|
| Accounts | `/finance/accounts` | Bank and cash accounts with opening balances; open one to see its transactions |
| Transactions | `/finance/transactions` | Every movement of money; import bank statements and reconcile |
| Expenses | `/finance/expenses` | Record expenses with category and receipt |
| Invoices | `/finance/invoices` | Invoices to clients and the payments against them |
| Retainers | `/finance/retainers` | Recurring client agreements that raise invoices automatically |
| Bills | `/finance/bills` | What you owe suppliers |
| Recurring | `/finance/recurring` | Recurring costs such as subscriptions and rent |
| Costs | `/finance/costs` | Cost tracking |
| Reports | `/finance/reports` | Cash flow, profit and loss, revenue by client, payroll trend, runway and budgets, with Excel or CSV export |
| Settings | `/finance/settings` | Chart of accounts and expense categories |

![Expenses list with categories, receipts and approval status](../screenshots/expenses.png)

## Step by step: first month

1. Add your accounts with opening balances (also a Launch hub step).
2. Import the bank statement for the month on **Transactions** and reconcile each line.
3. Record expenses with receipts (the "Record an expense" command is in the ⌘K palette).
4. Raise invoices, or set up a retainer to raise them for you.
5. Open **Reports** and export what your accountant needs.

## Tips

- Payroll runs appear in the payroll trend report, so salary cost and the rest of the books are read together.
- Finance ledgers are append-only: correct mistakes with a reversing entry.
- Amounts are stored as integer minor units with a currency code.
