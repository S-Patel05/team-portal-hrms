import "server-only";
import { and, asc, desc, eq, inArray, isNull, lte, max, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, can } from "@/platform/authz/policy";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { publish, channels } from "@/platform/realtime/publish";
import { addDaysToDate, todayIn } from "@/platform/time";
import type { Actor } from "@/platform/authz/actor";
import { deactivateEmployee, revokeAllowedEmail } from "@/modules/identity/service";
import {
  allowedEmails,
  checklistTemplateItems,
  checklistTemplates,
  employeeAssets,
  employeeChecklistItems,
  employeeChecklists,
  employeeWorkSchedules,
  employees,
} from "../schema";
import { CHECKLIST_ACTIONS, CHECKLIST_OWNERS, CHECKLIST_OWNER_LABELS, type ChecklistAction, type ChecklistOwner } from "../fields";
import { assertCanManagePerson } from "./shared";
import { orgTimezone } from "@/modules/settings/region";

type Kind = "onboarding" | "offboarding";

// ------------------------------------------------------------------ templates

export async function listTemplates(actor: Actor, kind?: Kind) {
  authorize(actor, "people.manage");
  const tpls = await db
    .select()
    .from(checklistTemplates)
    .where(and(isNull(checklistTemplates.archivedAt), kind ? eq(checklistTemplates.kind, kind) : undefined))
    .orderBy(asc(checklistTemplates.kind), desc(checklistTemplates.isDefault), asc(checklistTemplates.name));
  const items = tpls.length
    ? await db
        .select()
        .from(checklistTemplateItems)
        .where(inArray(checklistTemplateItems.templateId, tpls.map((t) => t.id)))
        .orderBy(asc(checklistTemplateItems.sortOrder))
    : [];
  return tpls.map((t) => ({ ...t, items: items.filter((i) => i.templateId === t.id) }));
}

export const templateSchema = z.object({
  kind: z.enum(["onboarding", "offboarding"]),
  name: z.string().trim().min(3, "Name the checklist").max(80),
  description: z
    .string()
    .trim()
    .max(300)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  isDefault: z.boolean().default(false),
});

export const templateItemSchema = z.object({
  title: z.string().trim().min(3, "Describe the task").max(140),
  description: z
    .string()
    .trim()
    .max(400)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  owner: z.enum(CHECKLIST_OWNERS),
  dueOffsetDays: z.number().int().min(-60).max(120),
  action: z.enum(CHECKLIST_ACTIONS).default("none"),
});

export async function saveTemplate(actor: Actor, templateId: string | null, raw: z.input<typeof templateSchema>) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  const input = templateSchema.parse(raw);
  return db.transaction(async (tx) => {
    if (input.isDefault) {
      await tx.update(checklistTemplates).set({ isDefault: false }).where(and(eq(checklistTemplates.kind, input.kind), isNull(checklistTemplates.archivedAt)));
    }
    let id = templateId;
    if (id) {
      const [existing] = await tx.select().from(checklistTemplates).where(eq(checklistTemplates.id, id));
      if (!existing) throw new NotFoundError("Checklist template not found.");
      if (existing.kind !== input.kind) throw new DomainError("A template’s kind can’t change.");
      await tx.update(checklistTemplates).set({ name: input.name, description: input.description ?? null, isDefault: input.isDefault }).where(eq(checklistTemplates.id, id));
    } else {
      const [row] = await tx.insert(checklistTemplates).values({ kind: input.kind, name: input.name, description: input.description ?? null, isDefault: input.isDefault }).returning();
      id = row.id;
    }
    await audit(actor, templateId ? "checklist.template.update" : "checklist.template.create", { type: "checklist_template", id }, { kind: input.kind }, { tx });
    return { id: id! };
  });
}

export async function archiveTemplate(actor: Actor, templateId: string) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    await tx.update(checklistTemplates).set({ archivedAt: new Date(), isDefault: false }).where(eq(checklistTemplates.id, templateId));
    await audit(actor, "checklist.template.archive", { type: "checklist_template", id: templateId }, {}, { tx });
  });
}

export async function addTemplateItem(actor: Actor, templateId: string, raw: z.input<typeof templateItemSchema>) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  const input = templateItemSchema.parse(raw);
  return db.transaction(async (tx) => {
    const [tpl] = await tx.select().from(checklistTemplates).where(eq(checklistTemplates.id, templateId));
    if (!tpl || tpl.archivedAt) throw new NotFoundError("Checklist template not found.");
    if (input.action === "deactivate_account" && tpl.kind !== "offboarding") throw new DomainError("Deactivation only belongs on offboarding checklists.");
    const [m] = await tx.select({ n: max(checklistTemplateItems.sortOrder) }).from(checklistTemplateItems).where(eq(checklistTemplateItems.templateId, templateId));
    const [row] = await tx
      .insert(checklistTemplateItems)
      .values({ templateId, title: input.title, description: input.description ?? null, owner: input.owner, dueOffsetDays: input.dueOffsetDays, action: input.action, sortOrder: (m?.n ?? 0) + 10 })
      .returning();
    await audit(actor, "checklist.template.item.add", { type: "checklist_template", id: templateId }, { itemId: row.id }, { tx });
    return row;
  });
}

export async function updateTemplateItem(actor: Actor, itemId: string, raw: z.input<typeof templateItemSchema>) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  const input = templateItemSchema.parse(raw);
  await db.transaction(async (tx) => {
    const [item] = await tx.select().from(checklistTemplateItems).where(eq(checklistTemplateItems.id, itemId));
    if (!item) throw new NotFoundError();
    await tx
      .update(checklistTemplateItems)
      .set({ title: input.title, description: input.description ?? null, owner: input.owner, dueOffsetDays: input.dueOffsetDays, action: input.action })
      .where(eq(checklistTemplateItems.id, itemId));
    await audit(actor, "checklist.template.item.update", { type: "checklist_template", id: item.templateId }, { itemId }, { tx });
  });
}

export async function removeTemplateItem(actor: Actor, itemId: string) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [item] = await tx.select().from(checklistTemplateItems).where(eq(checklistTemplateItems.id, itemId));
    if (!item) return;
    await tx.delete(checklistTemplateItems).where(eq(checklistTemplateItems.id, itemId));
    await audit(actor, "checklist.template.item.remove", { type: "checklist_template", id: item.templateId }, { itemId }, { tx });
  });
}

export async function moveTemplateItem(actor: Actor, itemId: string, direction: "up" | "down") {
  authorize(actor, "people.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [item] = await tx.select().from(checklistTemplateItems).where(eq(checklistTemplateItems.id, itemId));
    if (!item) throw new NotFoundError();
    const siblings = await tx.select().from(checklistTemplateItems).where(eq(checklistTemplateItems.templateId, item.templateId)).orderBy(asc(checklistTemplateItems.sortOrder));
    const idx = siblings.findIndex((s) => s.id === itemId);
    const swap = siblings[direction === "up" ? idx - 1 : idx + 1];
    if (!swap) return;
    const reordered = siblings.map((s) => s.id);
    [reordered[idx], reordered[direction === "up" ? idx - 1 : idx + 1]] = [swap.id, item.id];
    for (let i = 0; i < reordered.length; i++) {
      await tx.update(checklistTemplateItems).set({ sortOrder: (i + 1) * 10 }).where(eq(checklistTemplateItems.id, reordered[i]));
    }
  });
}

// ------------------------------------------------------------------ running checklists (ORG-08)

export interface StartChecklistInput {
  employeeId: string;
  kind: Kind;
  templateId?: string | null;
  /** Start date (onboarding) or last working day (offboarding). */
  anchorDate: string;
  note?: string | null;
}

export async function startChecklist(actor: Actor, input: StartChecklistInput) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.anchorDate)) throw new DomainError("Pick a valid date.", { anchorDate: ["Use YYYY-MM-DD"] });
  const result = await db.transaction(async (tx) => {
    const [emp] = await tx.select().from(employees).where(eq(employees.id, input.employeeId));
    if (!emp) throw new NotFoundError("Employee not found.");
    await assertCanManagePerson(tx, actor, emp);
    if (emp.status === "archived") throw new DomainError("This record is archived.");
    if (input.kind === "offboarding" && emp.id === actor.employeeId) throw new DomainError("Someone else has to run your offboarding.");
    const [open] = await tx
      .select({ id: employeeChecklists.id })
      .from(employeeChecklists)
      .where(and(eq(employeeChecklists.employeeId, emp.id), eq(employeeChecklists.kind, input.kind), eq(employeeChecklists.status, "open")));
    if (open) throw new ConflictError(`${emp.displayName} already has an open ${input.kind} checklist.`);

    const [tpl] = input.templateId
      ? await tx.select().from(checklistTemplates).where(and(eq(checklistTemplates.id, input.templateId), eq(checklistTemplates.kind, input.kind)))
      : await tx
          .select()
          .from(checklistTemplates)
          .where(and(eq(checklistTemplates.kind, input.kind), isNull(checklistTemplates.archivedAt)))
          .orderBy(desc(checklistTemplates.isDefault), asc(checklistTemplates.createdAt))
          .limit(1);
    const tplItems = tpl
      ? await tx.select().from(checklistTemplateItems).where(eq(checklistTemplateItems.templateId, tpl.id)).orderBy(asc(checklistTemplateItems.sortOrder))
      : [];

    const ownerFor = (owner: ChecklistOwner): string | null => {
      if (owner === "employee") return emp.status === "active" ? emp.id : actor.employeeId;
      if (owner === "manager") return emp.reportingManagerId ?? actor.employeeId;
      return actor.kind === "user" ? actor.employeeId : null;
    };

    const [checklist] = await tx
      .insert(employeeChecklists)
      .values({
        employeeId: emp.id,
        kind: input.kind,
        templateId: tpl?.id ?? null,
        title: `${input.kind === "onboarding" ? "Onboarding" : "Offboarding"}: ${emp.displayName}`,
        anchorDate: input.anchorDate,
        startedBy: actor.kind === "user" ? actor.employeeId : null,
        note: input.note ?? null,
      })
      .returning();

    type NewItem = typeof employeeChecklistItems.$inferInsert;
    const items: NewItem[] = tplItems.map((t, i) => ({
      checklistId: checklist.id,
      title: t.title,
      description: t.description,
      ownerId: ownerFor(t.owner),
      ownerLabel: CHECKLIST_OWNER_LABELS[t.owner],
      dueDate: addDaysToDate(input.anchorDate, t.dueOffsetDays),
      action: t.action,
      sortOrder: (i + 1) * 10,
    }));

    if (input.kind === "offboarding") {
      const assets = await tx.select().from(employeeAssets).where(and(eq(employeeAssets.employeeId, emp.id), isNull(employeeAssets.returnedOn)));
      let order = items.length * 10;
      for (const a of assets) {
        order += 10;
        items.push({
          checklistId: checklist.id,
          title: `Collect ${a.name}${a.assetTag ? ` (${a.assetTag})` : ""}`,
          description: a.serialNumber ? `Serial ${a.serialNumber}. Record its condition when it comes back.` : "Record its condition when it comes back.",
          ownerId: ownerFor("people_team"),
          ownerLabel: CHECKLIST_OWNER_LABELS.people_team,
          dueDate: input.anchorDate,
          action: "asset_return",
          assetId: a.id,
          sortOrder: order,
        });
      }
      if (!items.some((i) => i.action === "deactivate_account")) {
        items.push({
          checklistId: checklist.id,
          title: "Deactivate portal access",
          description: "Signs them out everywhere and blocks future sign-in.",
          ownerId: ownerFor("people_team"),
          ownerLabel: CHECKLIST_OWNER_LABELS.people_team,
          dueDate: input.anchorDate,
          action: "deactivate_account",
          sortOrder: order + 1000,
        });
      }
      await tx
        .insert(employeeWorkSchedules)
        .values({ employeeId: emp.id, lastWorkingDate: input.anchorDate })
        .onConflictDoUpdate({ target: employeeWorkSchedules.employeeId, set: { lastWorkingDate: input.anchorDate } });
    }
    if (items.length === 0) {
      items.push({
        checklistId: checklist.id,
        title: input.kind === "onboarding" ? "Welcome call with the People team" : "Exit conversation",
        ownerId: ownerFor("people_team"),
        ownerLabel: CHECKLIST_OWNER_LABELS.people_team,
        dueDate: input.anchorDate,
        action: "none",
        sortOrder: 10,
      });
    }
    const inserted = await tx.insert(employeeChecklistItems).values(items).returning();
    await audit(actor, `checklist.${input.kind}.start`, { type: "employee", id: emp.id }, { checklistId: checklist.id, items: inserted.length, templateId: tpl?.id ?? null }, { tx });

    const owners = new Map<string, number>();
    for (const i of inserted) if (i.ownerId) owners.set(i.ownerId, (owners.get(i.ownerId) ?? 0) + 1);
    for (const [ownerId, n] of owners) {
      await notify(
        {
          to: [ownerId],
          type: "org.checklist.assigned",
          title: `${n} ${input.kind} ${n === 1 ? "task" : "tasks"} for ${emp.displayName}`,
          body: `Due from ${inserted.reduce((m, i) => (i.dueDate && i.dueDate < m ? i.dueDate : m), "9999-12-31")}.`,
          href: ownerId === emp.id ? "/profile?tab=checklists" : `/people/${emp.id}?tab=checklists`,
          entity: { type: "employee_checklist", id: checklist.id },
          actorId: actor.kind === "user" ? actor.employeeId : null,
          dedupeKey: `checklist:${checklist.id}`,
        },
        tx,
      );
    }
    return { checklistId: checklist.id };
  });
  return result;
}

export async function listChecklistsForEmployee(actor: Actor, employeeId: string) {
  if (employeeId !== actor.employeeId) authorize(actor, "people.manage");
  const lists = await db.select().from(employeeChecklists).where(eq(employeeChecklists.employeeId, employeeId)).orderBy(desc(employeeChecklists.startedAt));
  return withItems(lists);
}

async function withItems(lists: (typeof employeeChecklists.$inferSelect)[]) {
  if (lists.length === 0) return [];
  const items = await db
    .select({
      item: employeeChecklistItems,
      ownerName: sql<string | null>`(select display_name from employees o where o.id = ${employeeChecklistItems.ownerId})`,
      completedByName: sql<string | null>`(select display_name from employees c where c.id = ${employeeChecklistItems.completedBy})`,
    })
    .from(employeeChecklistItems)
    .where(inArray(employeeChecklistItems.checklistId, lists.map((l) => l.id)))
    .orderBy(asc(employeeChecklistItems.sortOrder));
  return lists.map((l) => {
    const mine = items.filter((i) => i.item.checklistId === l.id).map((i) => ({ ...i.item, ownerName: i.ownerName, completedByName: i.completedByName }));
    return { ...l, items: mine, done: mine.filter((i) => i.completedAt).length, total: mine.length };
  });
}

/** Every open checklist across the company (People overview). */
export async function listOpenChecklists(actor: Actor) {
  authorize(actor, "people.manage");
  const lists = await db
    .select({ checklist: employeeChecklists, name: employees.displayName, photoFileId: employees.photoFileId, designation: employees.designation })
    .from(employeeChecklists)
    .innerJoin(employees, eq(employees.id, employeeChecklists.employeeId))
    .where(eq(employeeChecklists.status, "open"))
    .orderBy(asc(employeeChecklists.anchorDate));
  const full = await withItems(lists.map((l) => l.checklist));
  return full.map((c, i) => ({ ...c, employeeName: lists[i].name, designation: lists[i].designation, photoFileId: lists[i].photoFileId }));
}

/** Open checklist items assigned to the actor (profile + dashboard). */
export async function listMyChecklistItems(actor: Actor) {
  return db
    .select({
      id: employeeChecklistItems.id,
      title: employeeChecklistItems.title,
      dueDate: employeeChecklistItems.dueDate,
      action: employeeChecklistItems.action,
      checklistId: employeeChecklists.id,
      kind: employeeChecklists.kind,
      employeeId: employeeChecklists.employeeId,
      employeeName: employees.displayName,
    })
    .from(employeeChecklistItems)
    .innerJoin(employeeChecklists, eq(employeeChecklists.id, employeeChecklistItems.checklistId))
    .innerJoin(employees, eq(employees.id, employeeChecklists.employeeId))
    .where(and(eq(employeeChecklistItems.ownerId, actor.employeeId), isNull(employeeChecklistItems.completedAt), eq(employeeChecklists.status, "open")))
    .orderBy(asc(employeeChecklistItems.dueDate))
    .limit(50);
}

async function loadItem(itemId: string) {
  const [row] = await db
    .select({ item: employeeChecklistItems, checklist: employeeChecklists })
    .from(employeeChecklistItems)
    .innerJoin(employeeChecklists, eq(employeeChecklists.id, employeeChecklistItems.checklistId))
    .where(eq(employeeChecklistItems.id, itemId));
  if (!row) throw new NotFoundError("Checklist task not found.");
  return row;
}

/**
 * Complete a checklist task. The owner or the People team may tick manual tasks; system
 * actions (deactivation, alternate-email revocation, asset return) need people.manage and
 * run BEFORE the tick so the checklist never claims something that did not happen.
 */
export async function completeChecklistItem(actor: Actor, itemId: string, input: { note?: string | null; condition?: string | null } = {}) {
  assertWritable(actor);
  const { item, checklist } = await loadItem(itemId);
  const isOwner = item.ownerId === actor.employeeId;
  const isPeople = can(actor, "people.manage");
  if (!isOwner && !isPeople) throw new ForbiddenError("Only the task owner or the People team can complete this.");
  if (checklist.status !== "open") throw new ConflictError("This checklist is closed.");
  if (item.completedAt) return { checklistCompleted: false };
  const action = item.action as ChecklistAction;
  if (action !== "none" && !isPeople) throw new ForbiddenError("Only the People team can run this step.");

  if (action === "deactivate_account") {
    const [emp] = await db.select({ status: employees.status }).from(employees).where(eq(employees.id, checklist.employeeId));
    if (emp?.status === "active") await deactivateEmployee(actor, checklist.employeeId, input.note?.trim() || "Offboarding checklist");
  } else if (action === "revoke_alternate_emails") {
    const alts = await db
      .select({ id: allowedEmails.id })
      .from(allowedEmails)
      .where(and(eq(allowedEmails.employeeId, checklist.employeeId), isNull(allowedEmails.revokedAt)));
    for (const a of alts) await revokeAllowedEmail(actor, a.id);
  }

  return db.transaction(async (tx) => {
    const [locked] = await tx.select().from(employeeChecklistItems).where(eq(employeeChecklistItems.id, itemId)).for("update");
    if (!locked || locked.completedAt) return { checklistCompleted: false };
    if (action === "asset_return" && item.assetId) {
      await tx
        .update(employeeAssets)
        .set({ returnedOn: todayIn(actor.timezone), condition: input.condition?.trim() || null })
        .where(and(eq(employeeAssets.id, item.assetId), isNull(employeeAssets.returnedOn)));
    }
    await tx
      .update(employeeChecklistItems)
      .set({ completedAt: new Date(), completedBy: actor.employeeId, note: input.note?.trim() || null })
      .where(eq(employeeChecklistItems.id, itemId));
    await audit(actor, "checklist.item.complete", { type: "employee", id: checklist.employeeId }, { checklistId: checklist.id, itemId, action }, { tx, sensitive: action !== "none" });
    const [remaining] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(employeeChecklistItems)
      .where(and(eq(employeeChecklistItems.checklistId, checklist.id), isNull(employeeChecklistItems.completedAt)));
    let checklistCompleted = false;
    if ((remaining?.n ?? 0) === 0) {
      checklistCompleted = true;
      await tx.update(employeeChecklists).set({ status: "completed", completedAt: new Date() }).where(eq(employeeChecklists.id, checklist.id));
      await audit(actor, `checklist.${checklist.kind}.complete`, { type: "employee", id: checklist.employeeId }, { checklistId: checklist.id }, { tx });
      if (checklist.startedBy) {
        await notify(
          {
            to: [checklist.startedBy],
            type: "org.checklist.completed",
            title: `${checklist.title} is complete`,
            href: `/people/${checklist.employeeId}?tab=checklists`,
            entity: { type: "employee_checklist", id: checklist.id },
            actorId: actor.employeeId,
          },
          tx,
        );
      }
    }
    await publish(tx, channels.employee(actor.employeeId), { type: "checklist.updated", id: checklist.id });
    return { checklistCompleted };
  });
}

/** Re-open a manual task ticked by mistake. System actions cannot be undone here. */
export async function reopenChecklistItem(actor: Actor, itemId: string) {
  assertWritable(actor);
  const { item, checklist } = await loadItem(itemId);
  if (item.ownerId !== actor.employeeId && !can(actor, "people.manage")) throw new ForbiddenError();
  if (item.action !== "none") throw new DomainError("System steps can’t be undone from the checklist. Reactivate the account from the person’s record instead.");
  if (checklist.status === "cancelled") throw new ConflictError("This checklist was cancelled.");
  await db.transaction(async (tx) => {
    await tx.update(employeeChecklistItems).set({ completedAt: null, completedBy: null }).where(eq(employeeChecklistItems.id, itemId));
    if (checklist.status === "completed") await tx.update(employeeChecklists).set({ status: "open", completedAt: null }).where(eq(employeeChecklists.id, checklist.id));
    await audit(actor, "checklist.item.reopen", { type: "employee", id: checklist.employeeId }, { checklistId: checklist.id, itemId }, { tx });
  });
}

export async function addChecklistItem(actor: Actor, checklistId: string, input: { title: string; ownerId: string | null; dueDate: string | null }) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  const title = input.title.trim();
  if (title.length < 3) throw new DomainError("Describe the task.", { title: ["At least 3 characters"] });
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(employeeChecklists).where(eq(employeeChecklists.id, checklistId));
    if (!c || c.status !== "open") throw new ConflictError("This checklist is closed.");
    const [owner] = input.ownerId ? await tx.select({ name: employees.displayName }).from(employees).where(eq(employees.id, input.ownerId)) : [];
    const [m] = await tx.select({ n: max(employeeChecklistItems.sortOrder) }).from(employeeChecklistItems).where(eq(employeeChecklistItems.checklistId, checklistId));
    const [row] = await tx
      .insert(employeeChecklistItems)
      .values({ checklistId, title, ownerId: input.ownerId, ownerLabel: owner?.name ?? "Unassigned", dueDate: input.dueDate, sortOrder: (m?.n ?? 0) + 5 })
      .returning();
    await audit(actor, "checklist.item.add", { type: "employee", id: c.employeeId }, { checklistId, itemId: row.id }, { tx });
    if (input.ownerId) {
      await notify({ to: [input.ownerId], type: "org.checklist.assigned", title: `New ${c.kind} task: ${title}`, href: `/people/${c.employeeId}?tab=checklists`, actorId: actor.employeeId }, tx);
    }
    return row;
  });
}

export async function cancelChecklist(actor: Actor, checklistId: string, reason: string) {
  authorize(actor, "people.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(employeeChecklists).where(eq(employeeChecklists.id, checklistId)).for("update");
    if (!c) throw new NotFoundError();
    if (c.status !== "open") return;
    await tx.update(employeeChecklists).set({ status: "cancelled", cancelledAt: new Date(), note: reason || c.note }).where(eq(employeeChecklists.id, c.id));
    if (c.kind === "offboarding") await tx.update(employeeWorkSchedules).set({ lastWorkingDate: null }).where(eq(employeeWorkSchedules.employeeId, c.employeeId));
    await audit(actor, `checklist.${c.kind}.cancel`, { type: "employee", id: c.employeeId }, { checklistId, reason }, { tx });
  });
}

/** Worker: remind owners of tasks due today or overdue (once per item per day). */
export async function remindDueChecklistItems(now = new Date()) {
  const rows = await db
    .select({
      id: employeeChecklistItems.id,
      title: employeeChecklistItems.title,
      ownerId: employeeChecklistItems.ownerId,
      dueDate: employeeChecklistItems.dueDate,
      employeeId: employeeChecklists.employeeId,
      employeeName: employees.displayName,
      kind: employeeChecklists.kind,
      ownerTz: sql<string>`(select timezone from employees o where o.id = ${employeeChecklistItems.ownerId})`,
    })
    .from(employeeChecklistItems)
    .innerJoin(employeeChecklists, eq(employeeChecklists.id, employeeChecklistItems.checklistId))
    .innerJoin(employees, eq(employees.id, employeeChecklists.employeeId))
    .where(
      and(
        eq(employeeChecklists.status, "open"),
        isNull(employeeChecklistItems.completedAt),
        sql`${employeeChecklistItems.ownerId} IS NOT NULL`,
        lte(employeeChecklistItems.dueDate, todayIn("Pacific/Kiritimati", now)),
      ),
    );
  let sent = 0;
  for (const r of rows) {
    const today = todayIn(r.ownerTz ?? (await orgTimezone()), now);
    if (!r.dueDate || r.dueDate > today) continue;
    const overdue = r.dueDate < today;
    sent += await notify({
      to: [r.ownerId!],
      type: "org.checklist.reminder",
      title: `${overdue ? "Overdue" : "Due today"}: ${r.title}`,
      body: `${r.kind === "onboarding" ? "Onboarding" : "Offboarding"} for ${r.employeeName}.`,
      href: `/people/${r.employeeId}?tab=checklists`,
      entity: { type: "employee_checklist_item", id: r.id },
      dedupeKey: `checklist-reminder:${r.id}:${today}`,
    });
  }
  return sent;
}
