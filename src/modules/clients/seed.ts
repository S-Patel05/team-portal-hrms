import { eq } from "drizzle-orm";
import type { SeedModule } from "@/platform/seed-types";
import { clientContacts, clients, projectMembers, projects } from "./schema";

/**
 * Fictional demo clients (names, people and domains are made up; domains use .example) with
 * projects at different stages. Contacts are illustrative people, not real staff.
 * Idempotent: looks up by client name / project code. Owner: ENGINE.
 */
interface SeedClient {
  name: string;
  industry: string;
  website: string;
  location: string;
  status: "prospect" | "active";
  notes: string;
  contacts: { name: string; title: string; email: string; phone?: string; primary?: boolean }[];
  projects: {
    code: string;
    name: string;
    type: "new_build" | "update_existing" | "integration";
    status: "intake" | "discovery" | "specification" | "proposal";
    deadline: string | null;
    owner: string;
    members: string[];
    summary: string;
  }[];
}

export const SEED_CLIENTS: SeedClient[] = [
  {
    name: "Harborview Insurance Group",
    industry: "Insurance",
    website: "https://harborview-insurance.example",
    location: "New York, NY",
    status: "active",
    notes: "Independent agency. Leads arrive from three web forms and two vendors; agents work them in the existing CRM. Morgan ran the Build Blueprint session in October.",
    contacts: [
      { name: "Dana Whitfield", title: "Operations Director", email: "dana.whitfield@harborview-insurance.example", phone: "+1 561 555 0142", primary: true },
      { name: "Luis Ortega", title: "Sales Manager", email: "luis.ortega@harborview-insurance.example" },
    ],
    projects: [
      {
        code: "HVI-LEADS",
        name: "Lead distribution and CRM assistant",
        type: "integration",
        status: "specification",
        deadline: "2027-02-15",
        owner: "EMP-003",
        members: ["EMP-004", "EMP-002", "EMP-011"],
        summary: "Keep the CRM, connect the lead vendors, automate round-robin assignment by licence and state, and add an AI assistant that drafts first-touch follow-ups for agents to approve.",
      },
    ],
  },
  {
    name: "Coral Key Marine",
    industry: "Yacht servicing",
    website: "https://coralkeymarine.example",
    location: "Fort Lauderdale, FL",
    status: "active",
    notes: "Service crews track yachts, work orders and parts on whiteboards and a shared spreadsheet. Owner wants one place for crew schedules and vessel history.",
    contacts: [{ name: "Ray Callahan", title: "Owner", email: "ray@coralkeymarine.example", phone: "+1 954 555 0188", primary: true }],
    projects: [
      {
        code: "CKM-CREW",
        name: "Crew and yacht service management",
        type: "new_build",
        status: "discovery",
        deadline: "2027-04-30",
        owner: "EMP-003",
        members: ["EMP-006", "EMP-008", "EMP-009"],
        summary: "Replace the whiteboard and spreadsheet with a crew schedule, per-vessel service history and a parts log technicians can update from their phones.",
      },
    ],
  },
  {
    name: "Lakeside Venues",
    industry: "Event venues",
    website: "https://lakesidevenues.example",
    location: "Miami, FL",
    status: "active",
    notes: "Existing client. New request: get confirmed bookings into their accounting system without re-typing.",
    contacts: [{ name: "Priya Raman", title: "Head of Finance", email: "priya.raman@lakesidevenues.example", primary: true }],
    projects: [
      {
        code: "LKV-SYNC",
        name: "Booking to accounting sync",
        type: "update_existing",
        status: "intake",
        deadline: null,
        owner: "EMP-003",
        members: ["EMP-012", "EMP-013"],
        summary: "Bookings are confirmed in the venue platform and re-keyed into accounting by hand. Explore a direct sync before anything new is built.",
      },
    ],
  },
  {
    // Fictional client used by the SPECS seed (TableTop v2 Restaurant System specification).
    name: "Saffron House Restaurants",
    industry: "Restaurants",
    website: "https://saffronhouse.example.com",
    location: "Lahore, PK",
    status: "active",
    notes: "Three-branch restaurant group. Orders, kitchen tickets, inventory and Foodpanda orders live in separate tools; the owner wants one system across branches.",
    contacts: [{ name: "Imran Qureshi", title: "Owner", email: "imran@saffronhouse.example.com", primary: true }],
    projects: [
      {
        code: "SH-TABL",
        name: "TableTop v2 Restaurant System",
        type: "new_build",
        status: "specification",
        deadline: "2027-03-31",
        owner: "EMP-003",
        // Ivy (frontend) and Daniel (QA) are on the build so their project chat exists from day one.
        members: ["EMP-004", "EMP-008", "EMP-011", "EMP-007", "EMP-010"],
        summary: "One restaurant system across branches: POS and orders, kitchen display, inventory and recipes, purchasing, and a Foodpanda order import.",
      },
    ],
  },
  {
    // Fictional client used by the SPECS seed (second, draft specification).
    name: "Harbor Point Marine",
    industry: "Marina services",
    website: "https://harborpoint.example.com",
    location: "Fort Lauderdale, FL",
    status: "prospect",
    notes: "Marina wants boat owners to book service slots and see work-order status online instead of calling the front desk.",
    contacts: [{ name: "Claire Donovan", title: "General Manager", email: "claire@harborpoint.example.com", primary: true }],
    projects: [
      {
        code: "HPM-PORTAL",
        name: "Harbor Point Marine: Service Portal",
        type: "new_build",
        status: "discovery",
        deadline: null,
        owner: "EMP-003",
        members: ["EMP-011"],
        summary: "Customer portal for service bookings and work-order status, connected to the marina's existing scheduling tool.",
      },
    ],
  },
  {
    name: "Meadowbrook Distribution",
    industry: "Wholesale distribution",
    website: "https://meadowbrook-distribution.example",
    location: "Tampa, FL",
    status: "prospect",
    notes: "Inbound via /apply (situation: double entry). Orders arrive by email and are typed into the ERP. Blueprint session not booked yet.",
    contacts: [{ name: "Kevin Marsh", title: "COO", email: "kevin.marsh@meadowbrook-distribution.example", primary: true }],
    projects: [],
  },
];

export const seed: SeedModule | null = {
  name: "clients",
  async run({ db, employeeIdByCode, log }) {
    const morgan = employeeIdByCode.get("EMP-001")!;
    let created = 0;
    for (const c of SEED_CLIENTS) {
      let [client] = await db.select().from(clients).where(eq(clients.name, c.name)).limit(1);
      if (!client) {
        [client] = await db
          .insert(clients)
          .values({ name: c.name, industry: c.industry, website: c.website, location: c.location, status: c.status, notes: c.notes, accountOwnerId: morgan, createdBy: morgan })
          .returning();
        await db.insert(clientContacts).values(c.contacts.map((ct) => ({ clientId: client.id, name: ct.name, title: ct.title, email: ct.email, phone: ct.phone ?? null, isPrimary: ct.primary ?? false })));
        created++;
      }
      for (const p of c.projects) {
        const [existing] = await db.select({ id: projects.id, ownerId: projects.ownerId }).from(projects).where(eq(projects.code, p.code)).limit(1);
        if (existing) {
          // Re-seeding an existing database adds people newly listed on a project (never removes anyone).
          if (p.members.length)
            await db
              .insert(projectMembers)
              .values(p.members.map((code) => ({ projectId: existing.id, employeeId: employeeIdByCode.get(code)!, role: "member" as const, addedBy: existing.ownerId })))
              .onConflictDoNothing();
          continue;
        }
        const ownerId = employeeIdByCode.get(p.owner)!;
        const [proj] = await db
          .insert(projects)
          .values({ clientId: client.id, name: p.name, code: p.code, type: p.type, status: p.status, deadline: p.deadline, ownerId, summary: p.summary, createdBy: ownerId })
          .returning();
        await db.insert(projectMembers).values([
          { projectId: proj.id, employeeId: ownerId, role: "owner" as const, addedBy: ownerId },
          ...p.members.map((code) => ({ projectId: proj.id, employeeId: employeeIdByCode.get(code)!, role: "member" as const, addedBy: ownerId })),
        ]);
      }
    }
    log(`clients: ${created} created (${SEED_CLIENTS.length} total)`);
  },
};
