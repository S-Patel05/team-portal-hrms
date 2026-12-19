TEAM PORTAL — INDIA + US DEMO ROSTER PATCH
==========================================

WHAT THIS PATCH CHANGES
-----------------------
- Keeps the two existing US demo employees: EMP-001 Morgan Hale and EMP-012 Lucas Moreau.
- Replaces the 12 Pakistan-based demo employee identities with fictional Indian employees.
- Keeps employee codes, employee IDs, Better Auth user IDs, roles, manager links, team
  memberships, and employee-linked historical records intact.
- Sets the India employees to Asia/Kolkata and INR; US employees stay America/New_York and USD.
- Changes the attendance demo shift to an India day shift (09:00–18:00 IST) and keeps US
  Eastern hours for the two US employees.
- Updates timezone-dependent seed defaults and related demo text for the new India roster.

The new employee names and example.com email addresses are fictional demonstration data.
Do not use these as real employee identities or enter real bank/payroll details into this demo.
The Admin formerly shown as Nora Castillo (EMP-005) will be shown as Ananya Desai; the Admin
role and employee/user IDs are preserved. Morgan Hale remains the Super Admin / Founder.

IMPORTANT SCOPE LIMITS
----------------------
This patch changes the demo employee roster and core attendance/time-zone seed defaults.
It does NOT fully localize every demo module. Existing holiday seed data, finance/client
examples, legacy payroll runs and some historical documents may still contain Pakistan/PKR
references. Existing chat/EOD/task entries already stored in the database can also retain
old names in their message text; their employee author links resolve to the updated names.
Historical attendance/session timestamps are intentionally not rewritten.
Mixed INR/USD payroll in a single payroll run is not added by this patch.

SAFE INSTALLATION — WINDOWS POWERSHELL
--------------------------------------
1) Stop the Next.js terminal and worker terminal with Ctrl+C. Leave Docker Desktop running.

2) Create a database backup BEFORE applying the SQL update:

   $backupDir = "D:\GitHub\soham\database-backups"
   New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
   $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
   $dumpName = "portal_dev_before_india_$stamp.dump"
   docker exec portal-postgres pg_dump -U kw -d portal_dev -Fc -f "/tmp/$dumpName"
   docker cp "portal-postgres:/tmp/$dumpName" (Join-Path $backupDir $dumpName)
   Get-Item (Join-Path $backupDir $dumpName)

   Confirm that Get-Item shows a non-zero file size before continuing.

3) Extract this ZIP directly into:

   D:\GitHub\soham\team-portal-hrms-main

   Allow Windows to overwrite the listed files. The ZIP contains only the nine source
   files, one SQL update script and this README; it does not include node_modules,
   .env.local, package.json or your database.

4) Run the SQL update (it uses a transaction and checks that all 14 expected demo employee
   codes and the existing India/Lahore shift template are present):

   docker cp .\scripts\update-demo-roster-india-us.sql portal-postgres:/tmp/update-demo-roster-india-us.sql
   docker exec portal-postgres psql -v ON_ERROR_STOP=1 -U kw -d portal_dev -f /tmp/update-demo-roster-india-us.sql

   The SQL updates existing rows in place; it does not delete employees. If it reports an
   error, the transaction is rolled back. Keep the backup and send the full error output.

5) Verify the roster:

   docker exec portal-postgres psql -U kw -d portal_dev -c "SELECT employee_code, display_name, work_email, designation, city, country, timezone, pay_currency, role FROM employees ORDER BY employee_code;"

   Expected: EMP-001 and EMP-012 are still US / America/New_York / USD. The other 12
   employees should be India / Asia/Kolkata / INR.

6) Restart the app and worker in their separate terminals:

   Website terminal:
     pnpm dev

   Worker terminal (from another PowerShell terminal):
     $env:KW_PROCESS = "worker"
     pnpm exec tsx --import ./scripts/node-hooks.mjs --env-file-if-exists=.env.local src/worker/index.ts

   Refresh http://localhost:3000/directory.

DO NOT
------
- Do not run pnpm db:reset.
- Do not delete the portal-postgres container or its Docker volume.
- Do not re-run the full seed command as a substitute for the SQL update.
- Do not share .env.local, database dumps or real employee personal/payroll data.

FILES INCLUDED
--------------
src/platform/seed/base.ts
src/modules/org/seed.ts
src/modules/attendance/seed.ts
src/modules/leave/seed.ts
src/modules/eod/seed.ts
src/modules/tasks/seed.ts
src/modules/chat/seed.ts
src/modules/presence/seed.ts
src/modules/myspace/seed.ts
scripts/update-demo-roster-india-us.sql
