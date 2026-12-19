/**
 * Sample spec content for the seed: a fictional restaurant system engagement
 * (client, people and figures are made up). Built with small helpers so
 * the seed can evolve the document across versions and change requests by block id.
 */
import { newId } from "@/platform/ids";
import {
  normalizeParents,
  type AcKind,
  type Block,
  type BlockOf,
  type Classification,
  type HeadingRole,
  type NfrCategory,
  type Priority,
  type Provenance,
} from "./model/blocks";

type B<T extends Block["type"]> = BlockOf<T>;
const base = () => ({ id: newId(), parentId: null, visibility: "all" as const });

export const h = (text: string, level: 1 | 2 | 3 = 1, role: HeadingRole = "none", classification: Classification | null = null): B<"heading"> => ({
  ...base(),
  type: "heading",
  level,
  text,
  role,
  classification,
});
export const p = (text: string): B<"paragraph"> => ({ ...base(), type: "paragraph", content: [{ text }] });
export const rich = (...parts: [string, ("bold" | "italic" | "code")[]?][]): B<"paragraph"> => ({
  ...base(),
  type: "paragraph",
  content: parts.map(([text, marks]) => (marks ? { text, marks } : { text })),
});
export const list = (items: string[], style: "bullet" | "ordered" = "bullet"): B<"list"> => ({ ...base(), type: "list", style, items: items.map((t) => [{ text: t }]) });
export const table = (caption: string, rows: string[][]): B<"table"> => ({ ...base(), type: "table", caption, headerRow: true, rows });
export const callout = (tone: "note" | "info" | "warning" | "decision", text: string): B<"callout"> => ({ ...base(), type: "callout", tone, content: [{ text }] });

export const client = (quote: string, sourceRef: string): Provenance => ({ kind: "client_stated", quote, sourceRef });
export const inferred = (note: string): Provenance => ({ kind: "inferred", note });
export const standard = (note: string): Provenance => ({ kind: "standard_practice", note });
export const assumed = (note: string): Provenance => ({ kind: "assumption", note });

export const req = (
  title: string,
  statement: string,
  opts: { priority?: Priority; provenance: Provenance; classification?: Classification | null; rationale?: string; traces?: string[] },
): B<"requirement"> => ({
  ...base(),
  type: "requirement",
  reqKey: null,
  title,
  statement,
  rationale: opts.rationale ?? "",
  priority: opts.priority ?? "must",
  status: "active",
  classification: opts.classification ?? null,
  provenance: opts.provenance,
  traces: opts.traces ?? [],
});

export const ac = (kind: AcKind, given: string, when: string, then: string) => ({ id: newId(), kind, given, when, then });

export const story = (
  title: string,
  asA: string,
  iWant: string,
  soThat: string,
  acs: ReturnType<typeof ac>[],
  opts: { priority?: Priority; provenance: Provenance; classification?: Classification | null; traces?: string[] },
): B<"user_story"> => ({
  ...base(),
  type: "user_story",
  reqKey: null,
  title,
  asA,
  iWant,
  soThat,
  acceptanceCriteria: acs,
  priority: opts.priority ?? "must",
  status: "active",
  classification: opts.classification ?? null,
  provenance: opts.provenance,
  traces: opts.traces ?? [],
});

export const nfr = (
  title: string,
  category: NfrCategory,
  statement: string,
  m: { metric: string; threshold: string; condition: string; method: string },
  provenance: Provenance,
  priority: Priority = "must",
): B<"nfr"> => ({
  ...base(),
  type: "nfr",
  reqKey: null,
  title,
  category,
  statement,
  ...m,
  priority,
  status: "active",
  classification: null,
  provenance,
  traces: [],
});

export const term = (t: string, definition: string): B<"glossary_term"> => ({ ...base(), type: "glossary_term", term: t, definition });
export const assumption = (text: string, owner: string, acknowledged: boolean, validateBy = ""): B<"assumption"> => ({
  ...base(),
  type: "assumption",
  text,
  owner,
  validateBy,
  acknowledged,
});
export const risk = (text: string, likelihood: "low" | "medium" | "high", impact: "low" | "medium" | "high", mitigation: string, owner: string): B<"risk"> => ({
  ...base(),
  type: "risk",
  text,
  likelihood,
  impact,
  mitigation,
  owner,
});
export const question = (text: string, opts: { blocking: boolean; area: string; owner: string; whyItMatters: string }): B<"open_question"> => ({
  ...base(),
  type: "open_question",
  text,
  status: "open",
  answer: "",
  ...opts,
});

/** Named blocks the seed mutates in later versions. */
export interface RestaurantSpec {
  blocks: Block[];
  refs: {
    outOfScope: B<"list">;
    customerDisplay: B<"requirement">;
    nlqLatency: B<"nfr">;
    serviceChargeQuestion: B<"open_question">;
    printerQuestion: B<"open_question">;
    apiKeyAssumption: B<"assumption">;
    offlineStory: B<"user_story">;
    tillClose: B<"requirement">;
    nlqRequirement: B<"requirement">;
    posHeading: B<"heading">;
    reportingHeading: B<"heading">;
    assumptionsHeading: B<"heading">;
    openQuestionsHeading: B<"heading">;
  };
}

const CALL_1 = "Discovery call with owner, 2026-09-18";
const CALL_2 = "Kitchen walkthrough notes, 2026-09-22";

export function restaurantSpecV1(): RestaurantSpec {
  const outOfScope = list([
    "HR and payroll",
    "AI demand forecasting and automatic re-ordering",
    "CRM and customer loyalty programmes",
    "Native iOS and Android apps (the POS runs in the browser on tablets)",
    "Delivery platform integrations (Foodpanda, Uber Eats, Careem)",
    "Online payment processing; card payments stay on the existing standalone terminals",
    "Multi-currency and Urdu-language interface at launch (the architecture is translation-ready)",
  ]);
  const customerDisplay = req("Customer-facing display", "Where a second screen is attached to a till, the POS shows the running order total and items to the customer.", {
    priority: "could",
    provenance: inferred("Common in comparable POS rollouts; not raised by the client."),
    classification: "build",
  });
  const nlqLatency = nfr(
    "Natural-language answers are fast enough to use at the pass",
    "performance",
    "A manager's plain-English question returns an answer, with the query it ran, quickly enough to use during service.",
    {
      metric: "End-to-end NLQ answer time, from submit to rendered answer",
      threshold: "P95 ≤ 7 s; hard ceiling 15 s",
      condition: "On the on-site server, ≤ 8 concurrent staff users, schema slice for a branch manager",
      method: "Scripted set of 40 representative questions run 3 times in UAT; timings from server logs",
    },
    client("If I have to wait more than a few seconds I will just open the report.", CALL_1),
  );
  const serviceChargeQuestion = question("Is a service charge applied, at what rate, and is it mandatory or opt-in for the guest?", {
    blocking: true,
    area: "Point of sale",
    owner: "Imran Qureshi (client)",
    whyItMatters: "Changes bill totals, receipts, GL postings and the till close report.",
  });
  const printerQuestion = question("Which receipt printer models are on site, and are they USB or network printers?", {
    blocking: false,
    area: "Hardware",
    owner: "Branch manager",
    whyItMatters: "Determines the print driver approach (ESC/POS over network vs a local print bridge).",
  });
  const apiKeyAssumption = assumption(
    "The client procures and pays for the Anthropic API key used by natural-language reporting, and the on-site server can reach api.anthropic.com.",
    "Imran Qureshi (client)",
    false,
    "Before M4",
  );
  const offlineStory = story(
    "Keep taking orders when the internet drops",
    "cashier",
    "to keep opening, adding to and settling orders on my tablet while the connection to the server is down",
    "service never stops because of a network outage",
    [
      ac("happy", "the tablet has lost its connection to the server", "I open a new order, add items and send it to the kitchen", "the order is saved on the tablet, marked Offline, and printed on the kitchen printer"),
      ac("happy", "50 orders were taken offline on one tablet", "the connection returns", "all 50 orders sync within 60 seconds with no duplicates and receive server order numbers in sequence"),
      ac("negative", "an order was voided offline on one tablet and settled online on another", "the offline tablet syncs", "the void is rejected, the cashier sees why, and the conflict is listed for the manager"),
      ac("boundary", "the tablet has been offline for 8 hours", "the cashier tries to open a new order", "the POS asks a manager to confirm before continuing offline"),
    ],
    { provenance: client("Last month the internet went for two hours on a Friday night and we were writing orders on paper.", CALL_1), classification: "build" },
  );
  const tillClose = req("Till close reconciles to the paisa", "When a cashier closes a till session, the POS shows expected cash from recorded cash payments, the cashier enters counted cash, and any variance is posted to the cash-over/short account with the cashier's name.", {
    provenance: client("Every night we count the drawer and it never matches what the old system says.", CALL_1),
    classification: "build",
  });
  const nlqRequirement = req(
    "Ask questions about the business in plain English",
    "Managers can type a question such as “What was food cost percentage last week at the Riverside branch?” and get an answer with the underlying numbers, using a read-only database role limited to the tables their role may see.",
    { provenance: client("I want to ask the system a question like I ask my accountant.", CALL_1), classification: "automate", priority: "should" },
  );
  const posHeading = h("Point of sale and order management", 1, "module", "build");
  const reportingHeading = h("Reporting and natural-language questions", 1, "module", "automate");
  const assumptionsHeading = h("Assumptions, constraints and dependencies", 1, "assumptions");
  const openQuestionsHeading = h("Open questions", 1, "open_questions");

  // No "Document control" or "Commercial terms" sections: the export frame owns document control, and an SRS
  // never carries commercial content, not even as an empty heading (DOC-STYLE A2/C).
  const blocks: Block[] = [
    h("Executive summary"),
    p("Saffron House runs its restaurant on a standalone POS, a spreadsheet for stock, and an accountant who rebuilds the books from receipts each month. TableTop v2 replaces the POS and the stock spreadsheet with one system where every order, delivery and stock count posts to the books as it happens, keeps the existing card terminals, and lets managers ask questions about the business in plain English."),
    p("This specification describes what TableTop v2 must do and how each requirement will be accepted. It does not restate commercial or legal terms; those live in the proposal and agreement. After baseline, every change is raised as a change request. Amounts are in PKR, stored as integer paisa; times are shown in Asia/Karachi."),
    h("Goals and success measures"),
    list([
      "Close the till every night with a variance the cashier can explain, instead of an unexplained mismatch.",
      "Know food cost percentage per week without a manual stock reconciliation.",
      "Produce a trial balance the accountant accepts without re-keying sales.",
      "Keep serving when the internet drops.",
    ]),
    h("Scope", 1, "scope"),
    p("In scope for this engagement: point of sale with kitchen display, inventory with recipes, double-entry finance, vendors and purchasing, reporting with natural-language questions, and role-based access ready for more branches."),
    h("Out of scope", 1, "out_of_scope"),
    outOfScope,
    callout("note", "Anything above can be added later through a change request with its own scope and timeline, handled under the agreement."),
    h("Glossary", 1, "glossary"),
    term("Branch", "A physical restaurant location. Every operational record belongs to one branch."),
    term("Business day", "A 24-hour window starting at 04:00 PKT. An order at 02:30 belongs to the previous business day."),
    term("Cost of goods sold (COGS)", "The cost of ingredients consumed by sold items, posted at order close using moving average cost."),
    term("Kitchen Display System (KDS)", "The touchscreen at a kitchen station showing orders sent from the POS."),
    term("Moving average cost (MAC)", "Inventory cost method: ((quantity on hand × current average) + (incoming quantity × incoming cost)) ÷ (quantity on hand + incoming quantity)."),
    term("Natural-language query (NLQ)", "A question typed in plain English that the system answers from the database through a read-only role."),
    term("Purchase order (PO)", "A commitment to buy agreed quantities from a vendor at agreed prices."),
    term("Goods received note (GRN)", "The record of a delivery received from a vendor, with quantities and costs."),
    term("Three-way match", "Comparison of purchase order, GRN and vendor invoice for quantity and price agreement within set tolerances."),
    term("Till session", "The period from opening to closing one cashier's drawer; the unit of cash reconciliation."),
    term("Point of sale (POS)", "The ordering and payment application used by cashiers and waiters on tablets."),
    term("Role-based access control (RBAC)", "Permissions granted to roles, and roles granted to users per branch."),
    term("Federal Board of Revenue (FBR)", "Pakistan's tax authority; sales tax rates and invoice rules follow FBR requirements."),
    term("Paisa", "One hundredth of a Pakistani rupee. All amounts are stored as whole paisa."),
    h("Stakeholders and personas"),
    table("Personas", [
      ["Persona", "What they need", "Key tasks"],
      ["Owner", "Trustworthy numbers without chasing staff", "Reads dashboards, asks questions, approves large discounts"],
      ["Branch manager", "Smooth service and controlled costs", "Opens and closes the day, approves voids, runs stock counts"],
      ["Cashier", "Fast, forgiving ordering", "Takes orders, splits bills, settles payments, closes the till"],
      ["Chef", "Clear tickets in the right order", "Works the KDS, bumps tickets, records wastage"],
      ["Store keeper", "Accurate stock with little typing", "Receives deliveries, records counts and transfers"],
      ["Accountant", "Books that close without re-keying", "Reviews postings, matches invoices, closes periods"],
    ]),
    h("System overview"),
    p("TableTop v2 is a single-tenant web application that runs on a server on the restaurant's network, with tablets for the POS and screens for the kitchen. Modules share one database and one set of permissions."),
    {
      ...base(),
      type: "diagram",
      kind: "mermaid",
      caption: "Module dependencies",
      source: "flowchart LR\n  RBAC[Access control] --> POS\n  RBAC --> INV[Inventory]\n  RBAC --> FIN[Finance]\n  POS --> INV\n  INV --> FIN\n  VEN[Vendors] --> INV\n  VEN --> FIN\n  FIN --> REP[Reporting]\n  REP --> NLQ[Natural-language questions]",
    },
    posHeading,
    p("Ordering for dine-in and takeaway on tablets, with kitchen routing, split bills, discounts and till sessions."),
    h("Requirements", 2),
    req("Dine-in orders by table", "A waiter opens an order against one of the 14 tables, adds items with modifiers, and sends it to the kitchen; the table shows as occupied until the order is settled.", {
      provenance: client("We have 14 tables and I want to see at a glance which ones are waiting for food.", CALL_1),
      classification: "build",
    }),
    req("Split bills equally or by item", "A cashier can split an order equally between N guests or by assigning items to guests; each part is settled separately and all parts reconcile to the order total.", {
      provenance: client("Groups always want to split the bill and it takes forever.", CALL_1),
      classification: "build",
    }),
    req("Voids need a reason and permission", "Voiding an item that was sent to the kitchen requires a reason and a role allowed to void; items already paid for are refunded instead.", {
      provenance: standard("Standard POS control against unrecorded sales."),
      classification: "build",
    }),
    tillClose,
    req("Existing card terminals stay", "Card payments are taken on the restaurant's current standalone card terminals; the POS records the card amount and terminal reference without processing the card itself.", {
      provenance: client("The bank gave us the card machines and I do not want to change them.", CALL_1),
      classification: "keep",
    }),
    customerDisplay,
    h("User stories", 2),
    story(
      "Send an order to the kitchen",
      "waiter",
      "to send a table's order to the kitchen with one tap",
      "the right station starts cooking without me walking to the pass",
      [
        ac("happy", "an order with a grill item and a drink", "I tap Send to kitchen", "the grill item appears on the grill KDS within 500 ms and the drink on the bar printer"),
        ac("negative", "an order with no items", "I tap Send to kitchen", "nothing is sent and I see “Add at least one item”"),
        ac("boundary", "an item whose modifier group is required", "I try to send it without choosing a modifier", "the POS asks for the modifier before sending"),
      ],
      { provenance: client("The kitchen loses paper tickets on busy nights.", CALL_2), classification: "build" },
    ),
    offlineStory,
    h("Inventory and recipes", 1, "module", "build"),
    p("Ingredients, recipes, deliveries, stock counts and wastage, with stock reduced automatically when orders close."),
    req("Recipes deplete stock at order close", "Each menu item has a recipe of ingredient quantities and yields; when an order closes, ingredient stock is reduced by the effective quantity of each sold item.", {
      provenance: client("I want to know what the kitchen should have used against what it actually used.", CALL_2),
      classification: "build",
    }),
    req("Stock is valued at moving average cost", "Every receipt of stock updates the ingredient's MAC; COGS at order close uses the MAC at that moment.", {
      provenance: standard("Moving average is the accountant's preferred method for food inventory."),
      classification: "build",
    }),
    req("Physical counts show variance", "A store keeper records a stock count; the system shows book quantity, counted quantity and variance per ingredient, and posts approved variances to the books.", {
      provenance: inferred("Needed to make food cost reporting trustworthy; implied by the client's stock-loss concern."),
      classification: "build",
    }),
    story(
      "Receive a delivery",
      "store keeper",
      "to record a delivery against its purchase order",
      "stock and costs are right without retyping the vendor's invoice",
      [
        ac("happy", "an open purchase order for 20 kg chicken at PKR 900/kg", "I receive 20 kg at the PO price", "stock increases by 20 kg, the MAC updates, and a GRN is created"),
        ac("negative", "a delivery with no matching purchase order", "I try to receive it", "I must pick a vendor and a reason, and a manager is notified"),
        ac("boundary", "a delivery 3% over the ordered quantity with a 2% tolerance", "I receive it", "the GRN is flagged for three-way match review"),
      ],
      { provenance: client("Deliveries come at 7 am and nobody checks the weights.", CALL_2), classification: "build" },
    ),
    h("Finance and vendors", 1, "module", "build"),
    p("Double-entry books posted automatically from operations, vendor bills with three-way match, and monthly period close."),
    req("Operations post to the books automatically", "Order close, payments, deliveries, wastage and stock counts post balanced journal entries using configurable posting rules; nobody re-keys sales.", {
      provenance: client("My accountant spends three days a month typing in sales.", CALL_1),
      classification: "build",
    }),
    req("Vendor bills are matched before payment", "A vendor invoice can be approved for payment only when it matches the purchase order and GRN within the configured price and quantity tolerances, or a manager overrides with a reason.", {
      provenance: standard("Three-way match is the standard control for payables."),
      classification: "build",
    }),
    req("Daily sales summary reaches the accountant's workbook", "Each business day's sales, tax and payment totals are exported to the accountant's existing Excel workbook format and emailed at 06:00 PKT.", {
      provenance: client("My accountant lives in Excel and is not going to change.", CALL_1),
      classification: "connect",
      priority: "should",
    }),
    reportingHeading,
    p("Dashboards and reports for daily operations, plus plain-English questions for managers."),
    nlqRequirement,
    req("Reports respect branch and role", "Every report and every natural-language answer only includes branches and figures the user's role may see.", {
      provenance: standard("Least-privilege access for reporting."),
      classification: "build",
    }),
    h("Access control and branches", 1, "module", "build"),
    req("Second branch is configuration, not development", "Adding a branch, its tables, stations and staff roles is done in settings; consolidated reports span branches for users allowed to see them.", {
      provenance: client("If this works we open in Canal View next year.", CALL_1),
      classification: "build",
      priority: "should",
    }),
    h("Non-functional requirements", 1, "nfr"),
    nfr(
      "Adding an item feels instant",
      "performance",
      "Adding a line item to an open order responds without a visible wait.",
      { metric: "Server response time for add-line-item", threshold: "P95 ≤ 120 ms; hard ceiling 400 ms", condition: "LAN-connected tablet, 8 concurrent staff users, 200 orders/day", method: "k6 load test against staging hardware, 3 runs, P95 from server metrics" },
      standard("Engineering target tighter than the contractual 5-second page-load ceiling."),
    ),
    nfr(
      "Kitchen sees orders within half a second",
      "performance",
      "Orders sent from the POS appear on the KDS quickly enough that runners never re-shout orders.",
      { metric: "Time from Send to kitchen tap to ticket visible on KDS", threshold: "P95 ≤ 500 ms", condition: "LAN, both devices on the restaurant network", method: "Instrumented UAT run of 100 tickets with timestamps on both devices" },
      client("The kitchen needs to see the order before the waiter is back at the pass.", CALL_2),
    ),
    nlqLatency,
    nfr(
      "Nightly backups that are proven to restore",
      "reliability",
      "The database is backed up every night and a restore is rehearsed monthly.",
      { metric: "Successful restore of the latest nightly backup to a clean machine", threshold: "Restore completes in ≤ 60 minutes with zero data loss beyond the backup point", condition: "Monthly drill on the staging machine", method: "Documented drill with checksum comparison of row counts per table" },
      standard("Standard operational practice for on-premise systems."),
    ),
    assumptionsHeading,
    assumption("One branch at launch; the second branch is a configuration exercise after go-live.", "Example Co", true),
    assumption("The client provides the menu, modifiers and recipes in the agreed Excel template before week 3.", "Imran Qureshi (client)", true, "Week 3"),
    assumption("The restaurant network gives the server a static LAN address and tablets stay on the same network.", "Branch manager", true),
    apiKeyAssumption,
    h("Risks", 1, "risks"),
    risk("Recipe data arrives incomplete, so depletion and food cost are wrong at go-live.", "high", "high", "Recipe template with validation; chef walkthrough in week 2; go-live gate on 100% of top-50 items having recipes.", "Aisha Bello"),
    risk("Offline sync conflicts confuse cashiers during the first weeks.", "medium", "medium", "Conflict list for managers, training script, and a two-week hypercare period.", "Sam T"),
    risk("Natural-language question volume exceeds the monthly AI budget.", "medium", "low", "Monthly cap per branch with a usage meter and an alert at 80%.", "Leah Fischer"),
    openQuestionsHeading,
    serviceChargeQuestion,
    printerQuestion,
    h("Milestones and timeline"),
    table("Milestones", [
      ["Milestone", "Weeks", "Deliverables"],
      ["M1 Foundation", "1–3", "Access control, branches, users, audit log, deployment on the on-site server"],
      ["M2 POS and inventory", "4–8", "POS, KDS, offline mode, recipes, deliveries, stock counts"],
      ["M3 Finance and vendors", "9–12", "Posting rules, GL, vendor bills, three-way match, period close"],
      ["M4 Reporting and questions", "13–15", "Dashboards, reports, natural-language questions"],
      ["UAT and go-live", "16–17", "Acceptance runs, data migration, training, hypercare"],
    ]),
    h("Change control"),
    p("After baseline, every change is raised as a change request recording what changed, why, who asked for it, and its impact on scope and timeline. Approval produces a new baseline, and the drift log keeps the full history."),
    h("Acceptance and sign-off"),
    list(
      [
        "Every must-have user story passes its acceptance criteria in UAT on the client's hardware.",
        "The till close report reconciles to the day's cash payments to the paisa for 5 consecutive business days.",
        "The accountant accepts a month-end trial balance produced by the system.",
      ],
      "ordered",
    ),
  ];

  return {
    blocks: normalizeParents(blocks),
    refs: {
      outOfScope,
      customerDisplay,
      nlqLatency,
      serviceChargeQuestion,
      printerQuestion,
      apiKeyAssumption,
      offlineStory,
      tillClose,
      nlqRequirement,
      posHeading,
      reportingHeading,
      assumptionsHeading,
      openQuestionsHeading,
    },
  };
}

/** Insert `items` right after the block with id `afterId`. */
export function insertAfter(blocks: Block[], afterId: string, ...items: Block[]): Block[] {
  const i = blocks.findIndex((b) => b.id === afterId);
  if (i < 0) throw new Error(`insertAfter: block ${afterId} not found`);
  return normalizeParents([...blocks.slice(0, i + 1), ...items, ...blocks.slice(i + 1)]);
}

/** Replace a block by id with `fn(block)`. */
export function patch<T extends Block>(blocks: Block[], id: string, fn: (b: T) => T): Block[] {
  return blocks.map((b) => (b.id === id ? fn(b as T) : b));
}

/** A small second spec (another client, draft only) so the list shows more than one project. */
export function marineSpecBlocks(): Block[] {
  return normalizeParents([
    h("Executive summary"),
    p("Harbor Point Marine services about 60 yachts with a team of 12 technicians. Work orders, parts and technician hours live in a whiteboard and a shared spreadsheet. This specification covers a service portal that keeps their accounting package and connects it to scheduled maintenance."),
    h("Out of scope", 1, "out_of_scope"),
    list(["Replacing the accounting package", "Customer-facing mobile app"]),
    h("Glossary", 1, "glossary"),
    term("Work order (WO)", "A scheduled or reactive job on one yacht, with tasks, parts and technician time."),
    h("Work orders", 1, "module", "build"),
    req("Schedule recurring maintenance", "Service managers define maintenance plans per yacht (engine hours or calendar based) and the system creates WOs when they fall due.", {
      provenance: client("Half our missed services are because nobody looked at the engine hours.", "Intake call, 2026-11-10"),
      classification: "build",
    }),
    story(
      "Log hours against a work order",
      "technician",
      "to log my hours and parts on the WO from my phone at the dock",
      "invoices include everything I did",
      [ac("happy", "an open WO assigned to me", "I log 2.5 hours and two filters", "the WO shows my time and parts and the service manager sees them immediately")],
      { provenance: inferred("Implied by the invoicing complaint in the intake call."), classification: "build" },
    ),
    h("Accounting", 1, "module", "keep"),
    req("Keep the accounting package", "Invoices are created in the existing accounting package from completed WOs; the portal does not issue invoices itself.", {
      provenance: client("Our bookkeeper is happy with what she has.", "Intake call, 2026-11-10"),
      classification: "keep",
    }),
    h("Open questions", 1, "open_questions"),
    question("Does the accounting package expose an API, or do we export a file it can import?", {
      blocking: true,
      area: "Integration",
      owner: "Client bookkeeper",
      whyItMatters: "Decides between a Connect integration and a manual export.",
    }),
  ]);
}
