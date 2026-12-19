import { inArray, sql } from "drizzle-orm";
import type { SeedModule } from "@/platform/seed-types";
import { addDaysToDate, isWorkingDay, todayIn, zonedInstant } from "@/platform/time";
import { employees } from "@/modules/org/schema";
import { actionItems } from "@/modules/tasks/schema";
import { eodComments, eodItems, eodReports, type EodItemKind } from "./schema";

/** Sample data: the demo team works in this zone (an example, not a default). */
const SEED_TZ = "Asia/Kolkata";

/**
 * Module "eod" idempotent seed: the last three working days of EOD reports for the delivery
 * and design teams, with a couple of gaps (missing reports), one open and one resolved
 * blocker, a reviewed report with a comment thread, and two reports already in today.
 * Skips when any EOD report exists. Owner: WORK.
 */
type Lines = { done: string[]; in_progress: string[]; tomorrow: string[] };

const PEOPLE: Record<string, Lines[]> = {
  "EMP-004": [
    {
      done: ["Reviewed Dev’s queue worker PR", "Sprint check-in with the Atlas pod"],
      in_progress: ["Release plan for Atlas v2.3"],
      tomorrow: ["1:1s with Ishita and Kunal", "Unblock the invoice export with Atlas IT"],
    },
    {
      done: ["Estimated the Northfield Dental integration work with Diya", "Merged the carrier webhook retry changes"],
      in_progress: ["Release plan for Atlas v2.3"],
      tomorrow: ["Review the Android 15 crash repro"],
    },
    { done: ["Groomed the Atlas backlog for next sprint"], in_progress: ["Hiring loop for the DevOps role"], tomorrow: ["Sprint planning"] },
  ],
  "EMP-002": [
    {
      done: ["Add retry with backoff to the carrier webhook consumer", "Order-tracking endpoints deployed to staging"],
      in_progress: ["Build the order-tracking API for Atlas Logistics"],
      tomorrow: ["Pagination and ETA field for the tracking API", "Reproduce the Android 15 notification crash"],
    },
    {
      done: ["Shipment status model and migrations"],
      in_progress: ["Add retry with backoff to the carrier webhook consumer", "Build the order-tracking API for Atlas Logistics"],
      tomorrow: ["Deploy tracking endpoints to staging"],
    },
    { done: ["Spike: event-history pagination options"], in_progress: ["Build the order-tracking API for Atlas Logistics"], tomorrow: ["Shipment status model"] },
  ],
  "EMP-006": [
    { done: ["Design review of checkout mockups with Neha"], in_progress: ["Atlas design system v3 tokens"], tomorrow: ["Hand-off session with Ishita"] },
    { done: ["Shipment timeline frames v3 published"], in_progress: ["Atlas design system v3 tokens"], tomorrow: ["Checkout design review"] },
    { done: ["Usability test synthesis for the dispatcher app"], in_progress: ["Shipment timeline frames v3"], tomorrow: ["Publish timeline frames"] },
  ],
  "EMP-007": [
    { done: ["Timeline list with grouped events"], in_progress: ["Implement the shipment timeline screen from the new designs"], tomorrow: ["Empty and error states for the timeline"] },
    { done: ["Login screen focus order fixes"], in_progress: ["Implement the shipment timeline screen from the new designs"], tomorrow: ["Timeline list with grouped events"] },
    { done: ["Set up Storybook stories for the timeline components"], in_progress: ["Login screen accessibility fixes"], tomorrow: ["Start the timeline screen"] },
  ],
  "EMP-008": [
    { done: ["Queue worker retries and dead-letter handling"], in_progress: ["Move the Atlas invoice export job onto the queue worker"], tomorrow: ["Load test the export job once credentials arrive"] },
    { done: ["Invoice export job scaffolding"], in_progress: ["Move the Atlas invoice export job onto the queue worker"], tomorrow: ["Wire the export to staging"] },
    { done: ["Reviewed Aditya’s backup scripts"], in_progress: ["Invoice export job scaffolding"], tomorrow: ["Queue worker retries"] },
  ],
  "EMP-009": [
    { done: ["Guest checkout mockups", "Saved cards state"], in_progress: ["Checkout flow redesign: high-fidelity mockups"], tomorrow: ["Failed-payment state", "Prototype for the review"] },
    { done: ["Checkout user flow and wireframes"], in_progress: ["Checkout flow redesign: high-fidelity mockups"], tomorrow: ["Guest checkout mockups"] },
    { done: ["Competitive teardown of three checkout flows"], in_progress: ["Checkout wireframes"], tomorrow: ["User flow"] },
  ],
  "EMP-010": [
    { done: ["Test plan for Atlas v2.3"], in_progress: ["Regression suite updates for the tracking API"], tomorrow: ["Regression pass for Atlas v2.3"] },
    { done: ["Verified 12 bug fixes on staging"], in_progress: ["Test plan for Atlas v2.3"], tomorrow: ["Finish the test plan"] },
    { done: ["Exploratory testing of the dispatcher app"], in_progress: ["Bug triage with Priya"], tomorrow: ["Verify fixes on staging"] },
  ],
  "EMP-011": [
    { done: ["Northfield Dental discovery call notes", "Clarifying questions sent to Northfield"], in_progress: ["Draft the Build Blueprint for the Northfield Dental discovery call"], tomorrow: ["Blueprint draft review with Rohan"] },
    { done: ["Atlas change request CR-07 write-up"], in_progress: ["Discovery prep for Northfield Dental"], tomorrow: ["Northfield discovery call"] },
    { done: ["Updated the Atlas requirements traceability sheet"], in_progress: ["Atlas change request CR-07"], tomorrow: ["Discovery prep"] },
  ],
  "EMP-013": [
    { done: ["Backup restore drill on staging"], in_progress: ["Set up nightly Postgres backups for the Atlas staging cluster"], tomorrow: ["Alerting for failed backups"] },
    { done: ["Terraform module for the backup bucket"], in_progress: ["Nightly Postgres backups"], tomorrow: ["Restore drill"] },
    { done: ["Rotated staging TLS certificates"], in_progress: ["Backup bucket and IAM policy"], tomorrow: ["Terraform module"] },
  ],
};

const TODAY_LINES: Record<string, Lines> = {
  "EMP-013": {
    done: ["Set up nightly Postgres backups for the Atlas staging cluster", "Runbook for restoring from backup"],
    in_progress: ["Alerting for failed backups"],
    tomorrow: ["Cost review of the staging cluster"],
  },
  "EMP-007": {
    done: ["Fix focus order and contrast issues on the client login screen", "Timeline empty state"],
    in_progress: ["Implement the shipment timeline screen from the new designs"],
    tomorrow: ["Timeline error state", "Address Arjun’s review comments"],
  },
};

/** [code, dayIndex] pairs with no report (realistic gaps). */
const MISSING = new Set(["EMP-010:0", "EMP-011:1"]);
const MINUTES = [480, 465, 510, 495, 450, 525, 480, 470, 500];

export const seed: SeedModule | null = {
  name: "eod",
  async run(ctx) {
    const { db } = ctx;
    const [{ n }] = (await db.execute<{ n: number }>(sql`select count(*)::int as n from eod_reports`)).rows;
    if (n > 0) {
      ctx.log(`eod: ${n} reports already present, skipping`);
      return;
    }
    const indiaToday = todayIn(SEED_TZ, ctx.now);
    const workDays: string[] = [];
    for (let d = addDaysToDate(indiaToday, -1); workDays.length < 3; d = addDaysToDate(d, -1)) {
      if (isWorkingDay(d)) workDays.push(d);
    }
    const codes = [...Object.keys(PEOPLE)];
    const ids = codes.map((c) => ctx.employeeIdByCode.get(c)).filter((x): x is string => !!x);
    const tzRows = await db.select({ id: employees.id, tz: employees.timezone }).from(employees).where(inArray(employees.id, ids));
    const tzOf = new Map(tzRows.map((r) => [r.id, r.tz]));
    const itemRows = await db.select({ id: actionItems.id, title: actionItems.title, assignee: actionItems.assigneeEmployeeId }).from(actionItems);
    const itemFor = (empId: string, text: string) => itemRows.find((i) => i.title === text && i.assignee === empId)?.id ?? null;
    const reportIds = new Map<string, string>();
    let count = 0;

    const insertReport = async (code: string, workDate: string, lines: Lines, extra: { blocker?: string; blockerItem?: string; minutes: number; submitAt: string; reviewedBy?: string }) => {
      const empId = ctx.employeeIdByCode.get(code);
      if (!empId) return;
      const tz = tzOf.get(empId) ?? SEED_TZ;
      const submittedAt = zonedInstant(workDate, extra.submitAt, tz);
      if (submittedAt > ctx.now) return;
      const reviewer = extra.reviewedBy ? ctx.employeeIdByCode.get(extra.reviewedBy) : undefined;
      const [r] = await db
        .insert(eodReports)
        .values({
          employeeId: empId,
          workDate,
          timezone: tz,
          status: reviewer ? "reviewed" : "submitted",
          minutesWorked: extra.minutes,
          attendanceMinutes: null,
          submittedAt,
          late: false,
          reviewedAt: reviewer ? new Date(submittedAt.getTime() + 15 * 3600_000) : null,
          reviewedById: reviewer ?? null,
          createdAt: submittedAt,
          updatedAt: submittedAt,
        })
        .returning({ id: eodReports.id });
      const rows: (typeof eodItems.$inferInsert)[] = [];
      const add = (kind: EodItemKind, texts: string[]) =>
        texts.forEach((text, i) => rows.push({ reportId: r.id, kind, text, actionItemId: itemFor(empId, text), position: i, createdAt: submittedAt }));
      add("done", lines.done);
      add("in_progress", lines.in_progress);
      if (extra.blocker) rows.push({ reportId: r.id, kind: "blocker", text: extra.blocker, actionItemId: extra.blockerItem ?? null, position: 0, createdAt: submittedAt });
      add("tomorrow", lines.tomorrow);
      await db.insert(eodItems).values(rows);
      reportIds.set(`${code}:${workDate}`, r.id);
      count++;
    };

    for (const [idx, workDate] of workDays.entries()) {
      for (const [ci, code] of codes.entries()) {
        if (MISSING.has(`${code}:${idx}`)) continue;
        const empId = ctx.employeeIdByCode.get(code)!;
        const lines = PEOPLE[code][idx];
        const blocker =
          code === "EMP-008" && idx <= 1
            ? { blocker: "Staging database credentials for the invoice export still not shared by Atlas IT", blockerItem: itemFor(empId, "Move the Atlas invoice export job onto the queue worker") ?? undefined }
            : code === "EMP-007" && idx === 2
              ? { blocker: "Timeline frames are missing the error state; asked Kavya" }
              : {};
        await insertReport(code, workDate, lines, {
          ...blocker,
          minutes: MINUTES[(ci + idx) % MINUTES.length],
          submitAt: ["18:05", "18:20", "17:55", "18:40"][(ci + idx) % 4],
          reviewedBy: code === "EMP-002" && idx >= 1 ? "EMP-004" : code === "EMP-009" && idx === 2 ? "EMP-006" : undefined,
        });
      }
    }
    // Two people already reported today.
    for (const code of Object.keys(TODAY_LINES)) {
      await insertReport(code, indiaToday, TODAY_LINES[code], { minutes: 480, submitAt: code === "EMP-013" ? "13:45" : "14:10" });
    }

    // Older duplicate of Dev’s blocker is resolved (he re-reported it); Ishita’s design blocker resolved by Kavya.
    const devOld = reportIds.get(`EMP-008:${workDays[1]}`);
    if (devOld) {
      await db.execute(
        sql`update eod_items set resolved_at = ${zonedInstant(workDays[0], "10:00", SEED_TZ)}, resolved_by_id = ${ctx.employeeIdByCode.get("EMP-008")}, resolution_note = 'Carried over to the next report'
            where report_id = ${devOld} and kind = 'blocker'`,
      );
    }
    const ishita = reportIds.get(`EMP-007:${workDays[2]}`);
    if (ishita) {
      await db.execute(
        sql`update eod_items set resolved_at = ${zonedInstant(workDays[1], "11:15", SEED_TZ)}, resolved_by_id = ${ctx.employeeIdByCode.get("EMP-006")}, resolution_note = 'Error state added to the v3 frames'
            where report_id = ${ishita} and kind = 'blocker'`,
      );
    }
    // A short review thread on Arjun’s report.
    const mehta = reportIds.get(`EMP-002:${workDays[1]}`);
    if (mehta) {
      await db.insert(eodComments).values([
        {
          reportId: mehta,
          authorId: ctx.employeeIdByCode.get("EMP-004")!,
          body: "Nice progress on the webhook retries. Let’s pair on the Android 15 crash tomorrow before it slips further.",
          createdAt: zonedInstant(workDays[0], "10:30", SEED_TZ),
        },
        {
          reportId: mehta,
          authorId: ctx.employeeIdByCode.get("EMP-002")!,
          body: "Sounds good. I’ll have the repro on a Pixel emulator ready by 11.",
          createdAt: zonedInstant(workDays[0], "10:42", SEED_TZ),
        },
      ]);
    }
    ctx.log(`eod: ${count} reports over ${workDays.length} working days + today`);
  },
};
