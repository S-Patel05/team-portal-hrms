import { and, eq, sql } from "drizzle-orm";
import type { SeedContext, SeedModule } from "@/platform/seed-types";
import { addDaysToDate, isoWeekday, todayIn } from "@/platform/time";
import { employees } from "@/modules/org/schema";
import type { RepeatRule } from "./constants";
import { docToText, type DocNode } from "./doc";
import { myNotes, myReminders, myTodos } from "./schema";
import { nextOccurrence } from "./time";

/**
 * Module "myspace" idempotent seed: a few private to-dos, notes and reminders for Arjun Mehta (EMP-002),
 * so My space is not empty on first look. Nobody else has any, which is the point: signing in as
 * anyone else (or viewing as another employee) shows none of it. Skips when Arjun already has anything.
 */

const p = (text: string): DocNode => ({ type: "paragraph", content: [{ type: "text", text }] });
const h = (text: string): DocNode => ({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] });
const task = (text: string, checked = false): DocNode => ({ type: "taskItem", attrs: { checked }, content: [p(text)] });
const bullets = (...items: string[]): DocNode => ({ type: "bulletList", content: items.map((t) => ({ type: "listItem", content: [p(t)] })) });

export const seed: SeedModule = {
  name: "myspace",
  async run(ctx: SeedContext) {
    const owner = ctx.employeeIdByCode.get("EMP-002");
    if (!owner) return ctx.log("myspace: EMP-002 not seeded; skipped");
    const [has] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(myTodos).where(eq(myTodos.ownerId, owner));
    if ((has?.n ?? 0) > 0) return ctx.log("myspace: Arjun Mehta already has items; skipped");
    const [emp] = await ctx.db.select({ tz: employees.timezone }).from(employees).where(and(eq(employees.id, owner))).limit(1);
    const tz = emp?.tz ?? "Asia/Kolkata";
    const today = todayIn(tz, ctx.now);
    const day = (n: number) => addDaysToDate(today, n);

    const todos = await ctx.db
      .insert(myTodos)
      .values([
        { ownerId: owner, title: "Call the bank about the transfer fee on the remittance", priority: "high", dueDate: day(0), dueTime: "15:00", position: -5, notes: "Ask why the November fee was higher than October." },
        {
          ownerId: owner,
          title: "Renew the car registration",
          dueDate: day(1),
          position: -4,
          checklist: [
            { id: "c1", text: "Find last year’s token tax receipt", done: true },
            { id: "c2", text: "Pay online", done: false },
            { id: "c3", text: "Print the new sticker", done: false },
          ],
        },
        { ownerId: owner, title: "Read the new leave policy before Friday", dueDate: day(3), position: -3 },
        { ownerId: owner, title: "Plan a weekend trip to Jaipur", position: -2, notes: "Check flights after the 20th." },
        { ownerId: owner, title: "Review the INR expense tracking idea on a weekend", position: -1 },
        { ownerId: owner, title: "Buy printer paper", completedAt: new Date(ctx.now.getTime() - 3 * 3_600_000), position: 0 },
      ])
      .returning({ id: myTodos.id, title: myTodos.title });

    const docs: { title: string; color: string; pinned: boolean; tags: string[]; body: DocNode; hidden?: boolean }[] = [
      {
        title: "Ideas for the team offsite",
        color: "gold",
        pinned: true,
        tags: ["team", "ideas"],
        body: { type: "doc", content: [h("Ideas"), bullets("Half-day hackathon on the Atlas pod", "Show-and-tell: one demo per person", "Dinner somewhere in Riverside"), h("To check"), { type: "taskList", content: [task("Budget with Morgan"), task("Dates that avoid the payroll week", true)] }] },
      },
      {
        title: "Call times with New York",
        color: "blue",
        pinned: false,
        tags: ["us"],
        body: { type: "doc", content: [p("Best overlap: 6:00 PM – 9:00 PM IST generally overlaps with the New York morning; check the daylight-saving change each season."), p("After the US clocks change on 14 March it moves one hour earlier for us.")] },
      },
      {
        title: "Reading list",
        color: "none",
        pinned: false,
        tags: ["reading"],
        body: { type: "doc", content: [bullets("Designing Data-Intensive Applications, chapter 9", "The Pragmatic Programmer (again)")] },
        hidden: true,
      },
    ];
    await ctx.db.insert(myNotes).values(
      docs.map((d) => ({
        ownerId: owner,
        title: d.title,
        body: d.body as unknown as Record<string, unknown>,
        bodyText: docToText(d.body),
        color: d.color,
        pinned: d.pinned,
        tags: d.tags,
        archivedAt: d.hidden ? ctx.now : null,
      })),
    );

    const [y, m, d] = today.split("-").map(Number) as [number, number, number];
    const pad = (x: number) => String(x).padStart(2, "0");
    const tenth = d <= 10 ? `${y}-${pad(m)}-10` : m === 12 ? `${y + 1}-01-10` : `${y}-${pad(m + 1)}-10`;
    const bank = todos.find((t) => t.title.startsWith("Call the bank"))!;
    const reminders: { title: string; anchorDate: string; localTime: string; repeat: RepeatRule; todoId?: string; respectQuietHours?: boolean }[] = [
      { title: bank.title, anchorDate: day(0), localTime: "15:00", repeat: "none", todoId: bank.id },
      { title: "Stretch and refill water", anchorDate: day(0), localTime: "17:00", repeat: "weekdays" },
      { title: "Pay the electricity bill", anchorDate: tenth, localTime: "10:00", repeat: "monthly" },
      { title: "Weekly plan for the week ahead", anchorDate: day((8 - isoWeekday(today)) % 7), localTime: "09:00", repeat: "weekly", respectQuietHours: true },
    ];
    let n = 0;
    for (const r of reminders) {
      const at = nextOccurrence({ anchorDate: r.anchorDate, localTime: r.localTime, repeat: r.repeat, timezone: tz }, ctx.now);
      if (!at) continue;
      await ctx.db.insert(myReminders).values({
        ownerId: owner,
        title: r.title,
        todoId: r.todoId ?? null,
        timezone: tz,
        anchorDate: r.anchorDate,
        localTime: r.localTime,
        repeat: r.repeat,
        respectQuietHours: r.respectQuietHours ?? false,
        dueAt: at,
        fireAt: at,
      });
      n++;
    }
    ctx.log(`myspace: ${todos.length} to-dos, ${docs.length} notes and ${n} reminders for Arjun Mehta (private to him)`);
  },
};
