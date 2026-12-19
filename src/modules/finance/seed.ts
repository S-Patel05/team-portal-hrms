import { eq, sql } from "drizzle-orm";
import type { SeedModule } from "@/platform/seed-types";
import { loadActorForEmployee } from "@/platform/authz/load-actor";
import { decideApproval } from "@/platform/approvals";
import { expenseCategories, expenses, recurringExpenses, vendors } from "./schema";

/**
 * Finance seed: categories, vendors, recurring SaaS/rent templates and six months of
 * realistic Example Co expenses recorded through the service (threshold approvals included).
 * Runs after the payroll seed so expenses convert at the payroll effective rates.
 */
export const EXPENSE_CATEGORIES: [string, string][] = [
  ["Software & SaaS", "Subscriptions and developer tooling"],
  ["Office rent & utilities", "Office rent, electricity and building services"],
  ["Equipment", "Laptops, monitors and peripherals"],
  ["Internet & telecom", "Office internet, phones and mobile data"],
  ["Travel", "Client visits and team travel"],
  ["Contractors", "Short-term specialists"],
  ["Bank & transfer fees", "Wire and bank transfer charges outside payroll"],
  ["Team & welfare", "Team lunches, holiday gifts, celebrations"],
];

const VENDORS: [string, string | null][] = [
  ["Google Workspace", "workspace.google.com"],
  ["GitHub", "github.com"],
  ["Figma", "figma.com"],
  ["Anthropic", "anthropic.com"],
  ["Linear", "linear.app"],
  ["Canal View Business Centre", null],
  ["LESCO", "lesco.gov.pk"],
  ["Nayatel", "nayatel.com"],
  ["Jazz Business", "jazz.com.pk"],
  ["Daraz", "daraz.pk"],
  ["Apple", "apple.com"],
  ["PIA", "piac.com.pk"],
  ["First Example Bank", "wellsfargo.com"],
  ["Rooftop Grill", null],
];

/** [description, category, vendor, currency, amount, day, method, recurring?] */
type Rec = [string, string, string, "USD" | "PKR", string, number, "card" | "bank_transfer" | "cash"];
const RECURRING: Rec[] = [
  ["Google Workspace Business Standard (14 seats)", "Software & SaaS", "Google Workspace", "USD", "196.00", 3, "card"],
  ["GitHub Team (10 seats)", "Software & SaaS", "GitHub", "USD", "40.00", 5, "card"],
  ["Figma Professional (3 editors)", "Software & SaaS", "Figma", "USD", "45.00", 8, "card"],
  ["Lahore office rent", "Office rent & utilities", "Canal View Business Centre", "PKR", "185000", 1, "bank_transfer"],
  ["Office fibre 100 Mbps", "Internet & telecom", "Nayatel", "PKR", "9500", 10, "bank_transfer"],
];

/** [date, description, category, vendor, currency, amount, method, team slug?] */
type One = [string, string, string, string | null, "USD" | "PKR", string, "card" | "bank_transfer" | "cash" | "wise", string?];
const ONE_OFF: One[] = [
  ["2026-06-11", "Anthropic API usage, June", "Software & SaaS", "Anthropic", "USD", "312.40", "card", "platform-engineering"],
  ["2026-06-19", "Electricity bill, June", "Office rent & utilities", "LESCO", "PKR", "48250", "bank_transfer"],
  ["2026-06-24", "Team lunch after the Lakeside Venues launch", "Team & welfare", "Rooftop Grill", "PKR", "38600", "card", "platform-engineering"],
  ["2026-07-08", "MacBook Pro 14 for Hana Sato", "Equipment", "Apple", "USD", "1999.00", "card", "platform-engineering"],
  ["2026-07-15", "Anthropic API usage, July", "Software & SaaS", "Anthropic", "USD", "421.75", "card", "platform-engineering"],
  ["2026-07-21", "Electricity bill, July", "Office rent & utilities", "LESCO", "PKR", "56400", "bank_transfer"],
  ["2026-08-04", "Linear Standard annual plan", "Software & SaaS", "Linear", "USD", "480.00", "card"],
  ["2026-08-12", "27-inch monitors (2)", "Equipment", "Daraz", "PKR", "162000", "bank_transfer", "product-design"],
  ["2026-08-14", "Independence Day team event", "Team & welfare", null, "PKR", "27500", "cash"],
  ["2026-08-19", "Anthropic API usage, August", "Software & SaaS", "Anthropic", "USD", "388.10", "card", "platform-engineering"],
  ["2026-09-02", "Lahore to Karachi client workshop flights", "Travel", "PIA", "PKR", "96400", "card", "atlas-pod"],
  ["2026-09-16", "Anthropic API usage, September", "Software & SaaS", "Anthropic", "USD", "455.90", "card", "platform-engineering"],
  ["2026-09-22", "Mobile data packages for on-call engineers", "Internet & telecom", "Jazz Business", "PKR", "12000", "cash", "platform-engineering"],
  ["2026-09-29", "Incoming wire charges outside payroll", "Bank & transfer fees", "First Example Bank", "USD", "35.00", "card"],
  ["2026-10-06", "Penetration test for Harborview Insurance Group", "Contractors", null, "USD", "850.00", "wise", "atlas-pod"],
  ["2026-10-14", "Anthropic API usage, October", "Software & SaaS", "Anthropic", "USD", "502.35", "card", "platform-engineering"],
  ["2026-10-20", "Electricity bill, October", "Office rent & utilities", "LESCO", "PKR", "41800", "bank_transfer"],
  ["2026-11-05", "Mechanical keyboards and docks", "Equipment", "Daraz", "PKR", "74500", "bank_transfer", "platform-engineering"],
  ["2026-11-12", "Anthropic API usage, November to date", "Software & SaaS", "Anthropic", "USD", "268.20", "card", "platform-engineering"],
  ["2026-11-18", "Laptop for incoming QA engineer", "Equipment", "Apple", "USD", "1499.00", "card", "platform-engineering"],
];

export const seed: SeedModule | null = {
  name: "finance",
  async run(ctx) {
    const [{ n }] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(expenses);
    for (const [name, description] of EXPENSE_CATEGORIES) await ctx.db.insert(expenseCategories).values({ name, description }).onConflictDoNothing();
    for (const [name, website] of VENDORS) await ctx.db.insert(vendors).values({ name, website }).onConflictDoNothing();
    if (n > 0) return;
    const svc = await import("./service");
    await svc.getFinanceSettingsRow(ctx.db);
    const cats = new Map((await ctx.db.select().from(expenseCategories)).map((c) => [c.name, c.id]));
    const vens = new Map((await ctx.db.select().from(vendors)).map((v) => [v.name, v.id]));
    // Finance is top management only (FINX-01): Ravi M (Super Admin) records, Morgan (Super Admin) approves.
    const manager = (await loadActorForEmployee(ctx.employeeIdByCode.get("EMP-002")!, { userId: null, sessionId: null }))!;
    const admin = manager;
    const founder = (await loadActorForEmployee(ctx.employeeIdByCode.get("EMP-001")!, { userId: null, sessionId: null }))!;

    const existingRecurring = await ctx.db.select({ id: recurringExpenses.id }).from(recurringExpenses);
    if (existingRecurring.length === 0) {
      for (const [description, cat, vendor, currency, amount, day, method] of RECURRING) {
        await svc.saveRecurring(admin, { description, categoryId: cats.get(cat)!, vendorId: vens.get(vendor) ?? null, amount, currency, paymentMethod: method, dayOfMonth: day, startMonth: "2026-06-01" });
      }
    }
    for (const asOf of ["2026-06-28", "2026-07-28", "2026-08-28", "2026-09-28", "2026-10-28", "2026-11-24"]) {
      await svc.generateRecurringExpenses(admin, asOf);
    }

    const { samplePdf } = await import("@/modules/payroll/sample-pdf");
    for (const [i, [date, description, cat, vendor, currency, amount, method, team]] of ONE_OFF.entries()) {
      // Most one-off expenses carry a (clearly labelled sample) receipt; a few are left for follow-up.
      const receipt = i % 5 === 3 ? null : { filename: `receipt-${date}.pdf`, body: samplePdf(`Receipt — ${vendor ?? "Cash purchase"}`, [description, `${currency} ${amount} on ${date}`]) };
      const res = await svc.createExpense(
        manager,
        { description, categoryId: cats.get(cat)!, vendorId: vendor ? (vens.get(vendor) ?? null) : null, incurredOn: date, amount, currency, paymentMethod: method, teamId: team ? (ctx.teamIdBySlug.get(team) ?? null) : null },
        receipt,
      );
      // Older above-threshold expenses were approved by the founder; the latest one waits in the inbox.
      if (res?.approvalRequestId && date < "2026-11-15") {
        await decideApproval(founder, { requestId: res.approvalRequestId, decision: "approved", comment: "Approved, budgeted for this quarter." });
      }
    }
    // Approve the recurring rent entries that crossed the threshold.
    const pending = await ctx.db.select().from(expenses).where(eq(expenses.status, "pending_approval"));
    for (const p of pending) {
      if (p.recurringId && p.approvalRequestId) await decideApproval(founder, { requestId: p.approvalRequestId, decision: "approved", comment: "Standing office rent." });
    }
    ctx.log(`finance: ${EXPENSE_CATEGORIES.length} categories, ${VENDORS.length} vendors, ${ONE_OFF.length} one-off expenses + recurring`);
  },
};
