/**
 * Deterministic demo config builder (DEMO-01) used by the FakeProvider (AI_PROVIDER=fake)
 * and as the reference shape in tests. It turns a demo brief + tier scope sets into a full
 * config in the company's demo house style: a dashboard home, one screen per spec module with
 * the spec's own requirement IDs as hotspots, role switcher from the spec's personas,
 * seeded realistic data (relative dates, fixed seed), locked out-of-tier modules with a
 * plain blurb, at most one primary action per screen, "Demo only, nothing was sent." on
 * anything that would leave the building. No prices anywhere.
 *
 * Domain packs give it real vocabulary (restaurant operations today); any other spec gets
 * the generic pack built from the module's own requirement titles. Pure.
 */
import type { BriefModule, BriefRequirement, DemoBrief } from "./brief";
import type { DemoConfig, DemoModule } from "./config";
import { APP_NAME } from "@/config/brand";

export interface FixtureTier {
  key: string;
  name: string;
  /** Demo module ids (BriefModule.id) in this tier. */
  moduleIds: string[];
}

type Block = Record<string, unknown>;
type Dataset = DemoConfig["datasets"][string];

const toId = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30)
    .replace(/^([^a-z])/, "r$1") || "role";

const camel = (s: string) => {
  const parts = s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const c = parts.map((p, i) => (i ? p[0].toUpperCase() + p.slice(1) : p)).join("");
  return /^[a-z]/.test(c) ? c.slice(0, 24) : `d${c}`.slice(0, 24);
};

const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Fictional people for demo data. Client-facing output (BUILD-CONTRACT §9): never a employee's legal
 * or work name, and never a seeded client contact (a demo for one client must not show another client's
 * people). `tests/unit/demo-fixture-names.test.ts` enforces both against the seed roster and client contacts.
 */
const PEOPLE = {
  PKR: ["Areeba Shah", "Danish Mirza", "Kiran Baig", "Saad Butt", "Nimra Javed", "Junaid Akhtar", "Rabia Anwar", "Talha Sheikh", "Mahnoor Rizvi", "Waqas Chaudhry"],
  USD: ["Jenna Whitaker", "Marcus Bell", "Anika Lindqvist", "Tom Halvorsen", "Keisha Brown", "Rafael Mendes", "Grace Kim", "Owen Fitzgerald", "Amara Okafor", "Ben Cohen"],
} as const;

function peopleFor(currency: string): readonly string[] {
  return currency === "PKR" ? PEOPLE.PKR : PEOPLE.USD;
}

/** Up to 6 requirements per module, Musts first, stories before statements. */
function pickReqs(m: BriefModule, n = 6): BriefRequirement[] {
  const rank = { Must: 0, Should: 1, Could: 2, "Won't": 3 } as const;
  return [...m.requirements].sort((a, b) => rank[a.priority] - rank[b.priority] || (a.type === "user_story" ? -1 : 1) - (b.type === "user_story" ? -1 : 1)).slice(0, n);
}

const keys = (rs: BriefRequirement[]) => rs.map((r) => r.key).join(" ");

// ------------------------------------------------------------------ restaurant pack

function isRestaurant(b: DemoBrief): boolean {
  return /restaurant|kitchen|menu|dine|POS\b|point of sale/i.test(`${b.project} ${b.documentTitle} ${b.modules.map((m) => m.title).join(" ")} ${b.glossary.map((g) => g.term).join(" ")}`);
}

function restaurantDatasets(people: readonly string[]): Record<string, Dataset> {
  return {
    menu: {
      rows: [
        { name: "Chicken karahi", category: "Mains", price: 1850, station: "Grill" },
        { name: "Mutton biryani", category: "Rice", price: 1450, station: "Handi" },
        { name: "Daal makhni", category: "Mains", price: 950, station: "Handi" },
        { name: "Seekh kebab platter", category: "Grill", price: 1650, station: "Grill" },
        { name: "Garlic naan", category: "Bread", price: 180, station: "Tandoor" },
        { name: "Mint lemonade", category: "Drinks", price: 420, station: "Bar" },
        { name: "Kheer", category: "Dessert", price: 520, station: "Pass" },
        { name: "Chapli burger", category: "Grill", price: 1150, station: "Grill" },
      ],
    },
    orders: {
      rows: [
        { id: "ORD-4821", table: "T-07", type: "Dine-in", server: people[0], status: "In kitchen", items: 6, total: 7850, opened: "@0d 13:05" },
        { id: "ORD-4820", table: "Foodpanda", type: "Delivery", server: people[1], status: "Ready", items: 3, total: 3420, opened: "@0d 12:58" },
        { id: "ORD-4819", table: "T-12", type: "Dine-in", server: people[2], status: "Awaiting payment", items: 9, total: 12650, opened: "@0d 12:31" },
        { id: "ORD-4818", table: "T-04", type: "Dine-in", server: people[1], status: "Settled", items: 4, total: 5300, opened: "@0d 12:10" },
        { id: "ORD-4817", table: "Takeaway", type: "Takeaway", server: people[2], status: "Settled", items: 2, total: 2150, opened: "@0d 12:02" },
        { id: "ORD-4816", table: "T-09", type: "Dine-in", server: people[1], status: "Settled", items: 7, total: 9400, opened: "@0d 11:45" },
      ],
      generate: {
        count: 48,
        fields: {
          id: { seq: "ORD-{n}", start: 4760 },
          table: { pick: ["T-01", "T-02", "T-04", "T-05", "T-09", "T-11", "Takeaway", "Foodpanda"] },
          type: { weighted: { "Dine-in": 6, Takeaway: 2, Delivery: 3 } },
          server: { pick: [people[0], people[1], people[2], people[3]] },
          status: { weighted: { "In kitchen": 2, Ready: 1, "Awaiting payment": 2, Settled: 10, Voided: 1 } },
          items: { int: [1, 12] },
          total: { money: [650, 18500], step: 50 },
          opened: { date: [-13, 0] },
        },
      },
    },
    stock: {
      rows: [
        { item: "Chicken (bone-in)", unit: "kg", onHand: 6, par: 25, category: "Meat", status: "Below par" },
        { item: "Basmati rice", unit: "kg", onHand: 84, par: 60, category: "Dry goods", status: "OK" },
        { item: "Cooking oil", unit: "L", onHand: 12, par: 40, category: "Dry goods", status: "Below par" },
        { item: "Yoghurt", unit: "kg", onHand: 18, par: 15, category: "Dairy", status: "OK" },
        { item: "Tomatoes", unit: "kg", onHand: 22, par: 20, category: "Produce", status: "OK" },
        { item: "Mutton", unit: "kg", onHand: 9, par: 12, category: "Meat", status: "Count due" },
        { item: "Green chillies", unit: "kg", onHand: 3, par: 4, category: "Produce", status: "Count due" },
        { item: "Flour (atta)", unit: "kg", onHand: 55, par: 50, category: "Dry goods", status: "OK" },
      ],
    },
    deliveries: {
      generate: {
        count: 22,
        fields: {
          id: { seq: "GRN-{n}", start: 310 },
          vendor: { pick: ["Greenfield Poultry", "Crescent Traders", "Fresh Fields Produce", "Meadow Dairy", "Golden Oil Mills"] },
          status: { weighted: { Received: 6, "Short delivered": 1, "Awaiting invoice": 2 } },
          value: { money: [8000, 96000], step: 100 },
          received: { date: [-20, 0] },
        },
      },
    },
    bills: {
      rows: [
        { id: "BILL-1188", vendor: "Greenfield Poultry", status: "Price mismatch", amount: 48200, due: "@2d", match: "PO vs bill differs" },
        { id: "BILL-1187", vendor: "Golden Oil Mills", status: "Awaiting GRN", amount: 31500, due: "@5d", match: "No goods receipt yet" },
      ],
      generate: {
        count: 24,
        fields: {
          id: { seq: "BILL-{n}", start: 1150 },
          vendor: { pick: ["Greenfield Poultry", "Crescent Traders", "Fresh Fields Produce", "Meadow Dairy", "Golden Oil Mills", "City Gas & Power"] },
          status: { weighted: { Matched: 5, Approved: 3, Paid: 6, "Awaiting GRN": 1 } },
          amount: { money: [6000, 120000], step: 100 },
          due: { date: [-10, 20] },
          match: { pick: ["PO, GRN and bill agree", "Three-way match passed"] },
        },
      },
    },
    users: {
      rows: [
        { name: people[0], role: "Branch manager", branch: "Riverside", status: "Active", lastSeen: "@0d 09:12" },
        { name: people[1], role: "Cashier", branch: "Riverside", status: "Active", lastSeen: "@0d 12:40" },
        { name: people[2], role: "Cashier", branch: "Riverside", status: "Active", lastSeen: "@0d 12:55" },
        { name: people[3], role: "Chef", branch: "Riverside", status: "Active", lastSeen: "@0d 11:02" },
        { name: people[4], role: "Store keeper", branch: "Riverside", status: "Active", lastSeen: "@-1d 17:30" },
        { name: people[5], role: "Accountant", branch: "Head office", status: "Invited", lastSeen: "@-6d 10:00" },
        { name: people[6], role: "Cashier", branch: "Canal View (planned)", status: "Suspended", lastSeen: "@-21d 22:10" },
      ],
    },
    activity: {
      rows: [
        { title: "ORD-4821 sent to the grill and handi stations", who: "POS · Table 7", at: "@0d 13:05" },
        { title: "Stock count posted: chicken is 19 kg below par", who: people[4], at: "@0d 11:40" },
        { title: "BILL-1188 held: price differs from the purchase order", who: "Three-way match", at: "@0d 10:15" },
        { title: "Till closed and reconciled to the rupee", who: people[1], at: "@-1d 23:20" },
      ],
    },
  };
}

function restaurantModule(m: BriefModule, rs: BriefRequirement[], ctx: { owner: string; manager: string; people: readonly string[] }): { module: DemoModule; extra?: DemoModule } | null {
  const t = m.title.toLowerCase();
  const r = (i: number) => rs[i]?.key ?? rs[0]?.key;
  if (/point of sale|order|pos\b|sale/.test(t)) {
    const form: DemoModule = {
      id: "new",
      title: "New order",
      icon: "plus",
      nav: false,
      parent: m.id,
      reqs: r(0),
      description: "Open an order for a table, takeaway or delivery. It goes to the kitchen when you save.",
      blocks: [
        {
          type: "form",
          title: "Order details",
          req: r(0),
          dataset: "orders",
          idField: "id",
          idPattern: "ORD-{n}",
          submitLabel: "Send to kitchen",
          cancel: m.id,
          then: m.id,
          success: "{id} sent to the kitchen for {table}.",
          defaults: { status: "In kitchen", opened: "@0d", server: ctx.people[1] },
          fields: [
            { key: "table", label: "Table or channel", type: "select", required: true, half: true, options: ["T-01", "T-02", "T-04", "T-07", "T-12", "Takeaway", "Foodpanda"] },
            { key: "type", label: "Order type", type: "select", required: true, half: true, options: ["Dine-in", "Takeaway", "Delivery"] },
            { key: "items", label: "Items", type: "number", required: true, half: true, placeholder: "4", hint: "Number of dishes on the ticket." },
            { key: "total", label: "Bill total", type: "money", required: true, half: true, placeholder: "3450" },
            { key: "notes", label: "Kitchen note", type: "textarea", placeholder: "No green chillies in the karahi." },
          ],
        },
      ],
    };
    return {
      module: {
        id: m.id,
        title: m.title,
        icon: "receipt",
        group: "Service",
        reqs: keys(rs),
        blurb: "Take dine-in, takeaway and delivery orders on one screen, route them to kitchen stations, and settle bills by cash or card.",
        description: m.description || "Every open and settled order today. Cashiers see their own tables.",
        actions: [{ label: "New order", route: "new", icon: "plus", primary: true }],
        blocks: [
          {
            type: "table",
            title: "Orders",
            noun: "Orders",
            req: keys(rs.slice(0, 2)),
            dataset: "orders",
            filterBy: "status",
            filterOrder: ["In kitchen", "Ready", "Awaiting payment", "Settled", "Voided"],
            searchPlaceholder: "Search order, table or server",
            sort: { key: "opened", dir: "desc" },
            limit: 10,
            columns: [
              { key: "id", label: "Order" },
              { key: "table", label: "Table" },
              { key: "type", label: "Type", muted: true },
              { key: "server", label: "Server", muted: true },
              { key: "status", label: "Status", format: "badge" },
              { key: "opened", label: "Opened", format: "relative" },
              { key: "total", label: "Total", format: "money0" },
            ],
            actions: [
              {
                label: "Settle bill",
                when: { status: "Awaiting payment" },
                set: { status: "Settled" },
                toast: "{id} settled. The receipt printed at the counter.",
                confirm: { title: "Settle {id}?", body: "{items} items for {table}. The till total updates straight away.", ok: "Settle bill" },
              },
              { label: "Void order", when: { status: "In kitchen" }, set: { status: "Voided" }, toast: "{id} voided with a reason logged.", confirm: { title: "Void {id}?", body: "A manager reason is recorded with the void.", ok: "Void order", danger: true } },
            ],
          },
        ],
      },
      extra: form,
    };
  }
  if (/inventor|stock|recipe/.test(t)) {
    return {
      module: {
        id: m.id,
        title: m.title,
        icon: "box",
        group: "Kitchen",
        reqs: keys(rs),
        blurb: "Recipes deduct stock as dishes sell, deliveries are received against purchase orders, and counts show variance item by item.",
        description: m.description || "What is on the shelf against par, and what needs counting today.",
        blocks: [
          {
            type: "stats",
            dataset: "stock",
            req: r(0),
            items: [
              { label: "Items below par", where: { status: "Below par" }, note: "Order these first" },
              { label: "Counts due today", where: { status: "Count due" }, note: "Before dinner service" },
              { label: "Deliveries this week", dataset: "deliveries", days: 7, dateField: "received", note: "Received against a PO" },
            ],
          },
          {
            type: "table",
            title: "Stock on hand",
            noun: "Items",
            req: keys(rs.slice(0, 2)),
            dataset: "stock",
            filterBy: "status",
            filterOrder: ["Below par", "Count due", "OK"],
            searchPlaceholder: "Search item",
            limit: 8,
            columns: [
              { key: "item", label: "Item" },
              { key: "category", label: "Category", muted: true },
              { key: "onHand", label: "On hand", format: "number" },
              { key: "par", label: "Par", format: "number" },
              { key: "unit", label: "Unit", muted: true },
              { key: "status", label: "Status", format: "badge" },
            ],
            actions: [{ label: "Record count", when: { status: "Count due" }, set: { status: "OK" }, toast: "Count recorded for {item}. Variance posted to the books." }],
          },
          {
            type: "chart",
            kind: "hbar",
            span: 12,
            title: "Deliveries by vendor",
            sub: "Value received in the last 20 days.",
            req: r(1),
            dataset: "deliveries",
            groupBy: "vendor",
            series: [{ name: "Value", agg: "sum", field: "value" }],
            format: "money0",
          },
        ],
      },
    };
  }
  if (/financ|vendor|account|bill|ledger/.test(t)) {
    return {
      module: {
        id: m.id,
        title: m.title,
        icon: "file",
        group: "Back office",
        reqs: keys(rs),
        roles: [ctx.owner, ctx.manager, "accountant"].filter(Boolean),
        blurb: "Sales, deliveries and stock counts post to the general ledger as they happen, and vendor bills are paid only after a three-way match.",
        description: m.description || "Vendor bills checked against the purchase order and the goods received.",
        blocks: [
          {
            type: "stats",
            dataset: "bills",
            req: r(0),
            items: [
              { label: "Bills to approve", where: { status: "Matched" }, note: "Three-way match passed" },
              { label: "Held for review", where: { status: ["Price mismatch", "Awaiting GRN"] }, note: "Do not pay yet" },
              { label: "Paid this month", where: { status: "Paid" }, note: "Posted to the ledger" },
            ],
          },
          {
            type: "table",
            title: "Vendor bills",
            noun: "Bills",
            req: keys(rs.slice(0, 2)),
            dataset: "bills",
            filterBy: "status",
            filterOrder: ["Price mismatch", "Awaiting GRN", "Matched", "Approved", "Paid"],
            searchPlaceholder: "Search bill or vendor",
            sort: { key: "due", dir: "asc" },
            limit: 8,
            columns: [
              { key: "id", label: "Bill" },
              { key: "vendor", label: "Vendor" },
              { key: "match", label: "Match", muted: true },
              { key: "status", label: "Status", format: "badge" },
              { key: "due", label: "Due", format: "date" },
              { key: "amount", label: "Amount", format: "money0" },
            ],
            actions: [
              {
                label: "Approve",
                when: { status: "Matched" },
                set: { status: "Approved" },
                toast: "{id} approved for payment. Demo only, nothing was sent.",
                confirm: { title: "Approve {id}?", body: "{vendor}. The purchase order, goods receipt and bill agree.", ok: "Approve bill" },
              },
            ],
          },
        ],
      },
    };
  }
  if (/report|question|insight|analytic|dashboard/.test(t)) {
    return {
      module: {
        id: m.id,
        title: m.title,
        icon: "chart",
        group: "Insights",
        reqs: keys(rs),
        blurb: "Daily sales and food cost reports, plus plain-English questions about the business answered from the restaurant's own data.",
        description: m.description || "Sales and mix for the last two weeks, and the questions managers asked.",
        blocks: [
          { type: "chart", kind: "line", span: 8, title: "Orders per day", sub: "Last 14 days, all channels.", req: r(0), dataset: "orders", byDate: { field: "opened", days: 14 }, series: [{ name: "Orders" }] },
          { type: "chart", kind: "hbar", span: 4, title: "Sales by channel", sub: "Bill totals, last 14 days.", req: r(0), dataset: "orders", groupBy: "type", series: [{ name: "Sales", agg: "sum", field: "total" }], format: "moneyK" },
          {
            type: "list",
            span: 12,
            title: "Questions asked this week",
            req: r(1),
            items: [
              { q: "What was food cost on chicken karahi last week?", a: "31% of sales, up from 28%: the chicken price rose on Tuesday's delivery.", at: "@-1d 18:20" },
              { q: "Which server voided the most orders this month?", a: "No server stands out: 3 voids each at most, all with manager reasons.", at: "@-2d 11:05" },
              { q: "How many Foodpanda orders came in after 10 pm?", a: "41 in the last 14 days, 18% of delivery orders.", at: "@-3d 09:40" },
            ],
            primary: "{q}",
            secondary: "{a}",
            time: "at",
          },
          { type: "note", title: "How questions are answered", req: r(2), text: "The question is turned into a read-only query over this restaurant's data, the result is shown with the query used, and nothing outside the restaurant's own records is consulted." },
        ],
      },
    };
  }
  if (/access|branch|user|role|permission|security/.test(t)) {
    return {
      module: {
        id: m.id,
        title: m.title,
        icon: "users",
        group: "Back office",
        reqs: keys(rs),
        roles: [ctx.owner, ctx.manager].filter(Boolean),
        blurb: "Each person signs in with their own account and sees only their branch and their role's screens. A second branch is a setting, not a new build.",
        description: m.description || "Who can use the system, in which branch, and with which role.",
        blocks: [
          {
            type: "table",
            title: "People and roles",
            noun: "People",
            req: keys(rs.slice(0, 2)),
            dataset: "users",
            filterBy: "status",
            filterOrder: ["Active", "Invited", "Suspended"],
            searchPlaceholder: "Search name or role",
            limit: 10,
            columns: [
              { key: "name", label: "Name" },
              { key: "role", label: "Role" },
              { key: "branch", label: "Branch", muted: true },
              { key: "status", label: "Status", format: "badge" },
              { key: "lastSeen", label: "Last seen", format: "relative" },
            ],
            actions: [
              { label: "Suspend", when: { status: "Active" }, set: { status: "Suspended" }, toast: "{name} suspended. Their sessions ended.", confirm: { title: "Suspend {name}?", body: "They are signed out on every device straight away.", ok: "Suspend", danger: true } },
              { label: "Resend invite", when: { status: "Invited" }, toast: "Invite resent to {name}. Demo only, nothing was sent." },
            ],
          },
        ],
      },
    };
  }
  return null;
}

// ------------------------------------------------------------------ generic pack

function genericModule(m: BriefModule, rs: BriefRequirement[], dsName: string, people: readonly string[]): { module: DemoModule; dataset: Dataset } {
  const noun = clip(m.title.replace(/\b(management|module|system)\b/gi, "").trim() || m.title, 24);
  const prefix = (m.title.replace(/[^A-Za-z]/g, "").slice(0, 3) || "REC").toUpperCase();
  const subjects = rs.map((r) => clip(r.title, 60));
  const dataset: Dataset = {
    rows: subjects.slice(0, 2).map((s, i) => ({ id: `${prefix}-${120 + i}`, subject: s, owner: people[i % people.length], status: i === 0 ? "Blocked" : "In progress", updated: `@-${i}d 10:${String(15 + i * 10).padStart(2, "0")}` })),
    generate: {
      count: 32,
      fields: {
        id: { seq: `${prefix}-{n}`, start: 100 },
        subject: { pick: subjects.length ? subjects : [`${noun} record`] },
        owner: { pick: people.slice(0, 4) as unknown as string[] },
        status: { weighted: { Open: 4, "In progress": 3, Blocked: 1, Done: 6 } },
        updated: { date: [-14, 0] },
      },
    },
  };
  const mod: DemoModule = {
    id: m.id,
    title: m.title,
    icon: m.classification === "connect" ? "updown" : m.classification === "automate" ? "clock" : m.classification === "keep" ? "check" : "file",
    group: m.classification === "build" ? "Operations" : "Connected tools",
    reqs: keys(rs),
    blurb: clip(m.description || `${m.title}: ${subjects.slice(0, 2).join("; ")}.`, 220),
    description: clip(m.description || `Everything in ${m.title.toLowerCase()}, with who owns each item.`, 160),
    blocks: [
      {
        type: "stats",
        dataset: dsName,
        req: rs[0]?.key,
        items: [
          { label: "Open", where: { status: ["Open", "In progress", "Blocked"] }, note: "Not finished yet" },
          { label: "Blocked", where: { status: "Blocked" }, note: "Needs a decision" },
          { label: "Done in 14 days", where: { status: "Done" }, days: 14, dateField: "updated", note: "Closed recently" },
        ],
      },
      {
        type: "table",
        title: clip(noun, 60),
        noun: clip(noun, 24),
        req: keys(rs.slice(0, 2)),
        dataset: dsName,
        filterBy: "status",
        filterOrder: ["Open", "In progress", "Blocked", "Done"],
        sort: { key: "updated", dir: "desc" },
        limit: 10,
        columns: [
          { key: "id", label: "ID" },
          { key: "subject", label: "Item" },
          { key: "owner", label: "Owner", muted: true },
          { key: "status", label: "Status", format: "badge" },
          { key: "updated", label: "Updated", format: "relative" },
        ],
        actions: [{ label: "Mark done", when: { status: "In progress" }, set: { status: "Done" }, toast: "{id} marked done.", confirm: { title: "Mark {id} done?", body: "{subject}", ok: "Mark done" } }],
      },
    ],
  };
  return { module: mod, dataset };
}

// ------------------------------------------------------------------ assemble

export interface FixtureInput {
  brief: DemoBrief;
  tiers: FixtureTier[];
  tierKey: string;
}

export function buildFixtureConfig({ brief, tiers, tierKey }: FixtureInput): DemoConfig {
  const people = peopleFor(brief.currency);
  const restaurant = isRestaurant(brief);
  const personaNames = (brief.personas.length ? [...brief.personas] : ["Owner", "Manager", "Team member"]).slice(0, 4);
  // The dashboard belongs to someone senior: make sure the switcher has an owner/manager view.
  if (!personaNames.some((p) => /owner|manager|director|head|lead/i.test(p))) personaNames.unshift("Owner");
  personaNames.splice(5);
  const roles: DemoConfig["roles"] = [];
  const takenRoles = new Set<string>();
  personaNames.forEach((p, i) => {
    let id = toId(p);
    while (takenRoles.has(id)) id = `${id.slice(0, 28)}-${i}`;
    takenRoles.add(id);
    roles.push({ id, name: clip(titleCase(p), 40), person: { name: people[i % people.length], title: clip(titleCase(p), 50) }, home: "today" });
  });
  const owner = roles[0]?.id ?? "owner";
  const manager = roles[1]?.id ?? owner;
  if (restaurant && !takenRoles.has("accountant") && personaNames.some((p) => /account/i.test(p))) {
    const acc = roles.find((r) => /account/i.test(r.name));
    if (acc) acc.id = "accountant";
  }

  const datasets: Record<string, Dataset> = restaurant ? restaurantDatasets(people) : {};
  const modules: DemoModule[] = [];
  const extras: DemoModule[] = [];
  const requirements: NonNullable<DemoConfig["requirements"]> = {};
  const addReqs = (rs: BriefRequirement[]) => {
    for (const r of rs) requirements[r.key] = { title: clip(r.title, 90), priority: r.priority, ...(r.kind ? { kind: r.kind } : {}), ...(r.story ? { story: clip(r.story, 240) } : {}) };
  };

  for (const m of brief.modules) {
    const rs = pickReqs(m);
    addReqs(rs);
    const built = restaurant ? restaurantModule(m, rs, { owner, manager, people }) : null;
    if (built) {
      modules.push(built.module);
      if (built.extra && !extras.some((e) => e.id === built.extra!.id)) extras.push(built.extra);
    } else {
      const ds = camel(m.id);
      const g = genericModule(m, rs, ds, people);
      datasets[ds] = g.dataset;
      modules.push(g.module);
    }
  }
  // Roles that only make sense in a module the role list does not contain: drop unknown ids.
  for (const mod of modules) if (mod.roles) mod.roles = mod.roles.filter((r) => roles.some((x) => x.id === r));
  for (const mod of modules) if (mod.roles && mod.roles.length === 0) delete mod.roles;

  // Dashboard home (always included): numbers from the same datasets the screens list.
  const firstReq = modules.find((m) => m.reqs)?.reqs?.split(" ")[0];
  const dashBlocks: Block[] = [];
  if (restaurant && datasets.orders) {
    dashBlocks.push(
      {
        type: "stats",
        dataset: "orders",
        req: firstReq,
        items: [
          { label: "Open orders", where: { status: ["In kitchen", "Ready", "Awaiting payment"] }, note: "On the floor now" },
          { label: "Waiting to be paid", where: { status: "Awaiting payment" }, note: "Chase before close" },
          { label: "Sales today", agg: "sum", field: "total", where: { status: "Settled" }, days: 1, dateField: "opened", format: "money0", note: "Settled bills only" },
          { label: "Items below par", dataset: "stock", where: { status: "Below par" }, note: "Reorder today" },
        ],
      },
      { type: "chart", kind: "line", span: 8, title: "Orders opened", sub: "Last 14 days, all channels.", dataset: "orders", byDate: { field: "opened", days: 14 }, series: [{ name: "Orders" }] },
      { type: "chart", kind: "hbar", span: 4, title: "Where open orders sit", sub: "By status, all servers.", dataset: "orders", groupBy: "status", order: ["In kitchen", "Ready", "Awaiting payment"], where: { status: ["In kitchen", "Ready", "Awaiting payment"] } },
      { type: "list", span: 12, title: "Since this morning", dataset: "activity", primary: "{title}", secondary: "{who}", time: "at", limit: 4 },
    );
  } else {
    const ds = Object.keys(datasets)[0];
    if (ds) {
      dashBlocks.push(
        {
          type: "stats",
          dataset: ds,
          req: firstReq,
          items: [
            { label: "Open items", where: { status: ["Open", "In progress", "Blocked"] }, note: "Across this screen's work" },
            { label: "Blocked", where: { status: "Blocked" }, note: "Needs a decision" },
            { label: "Closed in 14 days", where: { status: "Done" }, days: 14, dateField: "updated", note: "Finished recently" },
          ],
        },
        { type: "chart", kind: "line", span: 8, title: "Items updated", sub: "Last 14 days.", dataset: ds, byDate: { field: "updated", days: 14 }, series: [{ name: "Updated" }] },
        { type: "chart", kind: "hbar", span: 4, title: "By status", sub: "All owners.", dataset: ds, groupBy: "status", order: ["Open", "In progress", "Blocked", "Done"] },
      );
    }
  }
  const today: DemoModule = {
    id: "today",
    title: "Today",
    icon: "home",
    group: restaurant ? "Service" : "Overview",
    ...(firstReq ? { reqs: firstReq } : {}),
    description: restaurant ? "What is on the floor, what is waiting to be paid, and what changed since opening." : "What is open, what is stuck, and what changed recently.",
    ...(extras.length ? { actions: [{ label: "New order", route: "new", icon: "plus", primary: true }] } : {}),
    blocks: dashBlocks.length ? dashBlocks : [{ type: "note", title: "Overview", text: "The modules in this option are listed on the left." }],
  };

  const moduleIdByBrief = new Map(brief.modules.map((m) => [m.id, m.id]));
  const demoTiers: DemoConfig["tiers"] = tiers.slice(0, 4).map((t) => ({
    id: toId(t.key).slice(0, 32),
    name: clip(t.name, 20),
    modules: [...new Set(["today", ...t.moduleIds.filter((id) => moduleIdByBrief.has(id)), ...(extras.length && t.moduleIds.some((id) => modules.find((m) => m.id === id)?.actions?.some((a) => a.route === "new")) ? ["new"] : [])])],
  }));
  // Every module must sit in at least one tier: the largest tier takes any stragglers.
  const all = [today, ...modules, ...extras];
  const last = demoTiers[demoTiers.length - 1];
  if (last) for (const m of all) if (!demoTiers.some((t) => t.modules.includes(m.id))) last.modules.push(m.id);
  const defaultTier = demoTiers.find((t) => t.id === toId(tierKey).slice(0, 32))?.id ?? demoTiers[0]?.id;

  // Role homes: the dashboard for the first two personas, their most relevant screen for the rest.
  roles.forEach((r, i) => {
    if (i >= 2) {
      const match = modules.find((m) => new RegExp(r.name.split(" ")[0], "i").test(`${m.title} ${m.description ?? ""}`));
      r.home = match && (!match.roles || match.roles.includes(r.id)) ? match.id : "today";
    }
  });
  if (restaurant) {
    const cashier = roles.find((r) => /cashier|server|waiter/i.test(r.name));
    if (cashier && datasets.orders) cashier.scope = { orders: { server: cashier.person?.name ?? people[1] } };
  }

  return {
    version: 1,
    brand: { product: clip(brief.product, 40), client: clip(brief.client, 60), builtBy: APP_NAME, theme: "light" },
    locale: { code: brief.locale, currency: brief.currency },
    seed: hash(`${brief.contentHash}:${tierKey}`) % 100_000,
    defaultRole: owner,
    defaultTier,
    tones: {
      "In kitchen": "warn",
      Ready: "info",
      "Awaiting payment": "warn",
      Settled: "good",
      Voided: "bad",
      "Below par": "bad",
      "Count due": "warn",
      OK: "good",
      Received: "good",
      "Short delivered": "bad",
      "Awaiting invoice": "warn",
      "Price mismatch": "bad",
      "Awaiting GRN": "warn",
      Matched: "info",
      Approved: "info",
      Paid: "good",
      Active: "good",
      Invited: "info",
      Suspended: "bad",
      Open: "info",
      "In progress": "warn",
      Blocked: "bad",
      Done: "good",
    },
    roles,
    tiers: demoTiers,
    requirements,
    datasets,
    modules: [today, ...modules, ...extras],
  };
}
