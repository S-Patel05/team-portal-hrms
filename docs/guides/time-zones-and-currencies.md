# Time zones and currencies

**Purpose:** make hours, days, reports and pay correct for a team spread across countries.
**Who uses it:** Admins and Super Admins configure it in **Settings** (`/settings`); everyone benefits.

![Company settings with office time zones and base and payout currency](../screenshots/settings-time-zones.png)

## Office time zones

Your organisation chooses the IANA time zones it works in (for example `America/New_York`, `Europe/London`, `Asia/Singapore`):

1. Open **Settings → Company → Work week and time zones**.
2. Add each zone your offices or people work in (up to 12) from the searchable picker, which lists every IANA zone with its current UTC offset. Give a zone an optional label such as "London office", and reorder with the arrow buttons.
3. Choose the **default zone**. It decides what "today" means for company-wide jobs, and new people start in it. Production setup sets the list from `SETUP_TIME_ZONES` (first = default). Until zones are chosen, days count in UTC and the Launch hub asks you to pick them.
4. Switch **Clock** on for the zones the top bar should show. Your own zone comes first, then four company zones inline; the rest open from a "+N" menu.

Earlier versions had a primary zone and one optional second zone. Upgrading runs migration `0026`, which turns them into the list (primary = default, both on the clock).

## Each person's zone

Every person has their own time zone on their People record. Attendance, EOD reminders, leave days and personal reminders are worked out in that zone:

- each punch is stored as an instant (UTC), and the **working day** it belongs to is computed in the person's zone when it is recorded, never recomputed later;
- **Working now** (`/team/now`) and the Directory show each person's local time;
- daylight-saving changes are handled by the time zone database. Zones that do not observe DST and zones that do can be mixed safely; the overlap between offices simply moves by an hour twice a year.

## Work week and hours

Settings also hold the company's work week and default start and end of the working day. Shift templates (**Attendance → Shifts**, `/attendance/shifts`) describe other working patterns.

## Base and payout currency

- **Base currency** (default `USD`): the contract and accounting currency. Salaries, slips and finance are kept in it.
- **Payout currency** (optional): the currency people are actually paid in. Setting one turns on the cross-border flow in payroll: record what was sent in the base currency, what arrived in the payout currency, and the proof of transfer. The effective rate is derived from the two amounts and stored. See [Payroll and salary slips](payroll-and-salary-slips.md).

All money is stored as integer minor units (cents) with a three-letter currency code, never as floating-point numbers.

## Tips

- Set people's zones before importing attendance or approving leave for them.
- Every change in Settings is recorded in the audit log.
