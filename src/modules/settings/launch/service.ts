import "server-only";
import { and, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize } from "@/platform/authz/policy";
import { DomainError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { notificationPreferences, notifications, pushSubscriptions } from "@/platform/notifications/schema";
import { todayIn } from "@/platform/time";
import type { Actor } from "@/platform/authz/actor";
import { employees } from "@/modules/org/schema";
import { workFirstName } from "@/modules/org/names";
import { signInAttempts } from "@/modules/identity/schema";
import { extensionGrants } from "@/modules/devices/schema";
import { launchSteps, memberOnboarding } from "../schema";
import { loadCompanySettings } from "../service";
import { gatherLaunchFacts, WELCOME_TYPE } from "./facts";
import { LAUNCH_STEP_BY_ID, summarizeLaunch, type LaunchFacts, type LaunchProgress, type LaunchStepId, type LaunchSummary } from "./steps";
import { parseWelcomeMarks, SKIP_PREFIX, summarizeWelcome, WELCOME_STEP_IDS, type WelcomeFacts, type WelcomeStepId } from "./welcome-steps";
import { allowedExtensionIds } from "@/modules/devices/config";
import { tourProgress } from "@/modules/tour/schema";
import { TOURS } from "@/modules/tour/tours";

/** App tours (not page tours): finishing one, or saying "Not now" to it, ticks the welcome tour step. */
const APP_TOUR_IDS = TOURS.filter((t) => t.kind === "app").map((t) => t.id);

// ------------------------------------------------------------------ launch checklist (Super Admin)

export async function loadLaunchProgress(): Promise<LaunchProgress> {
  const rows = await db.select({ stepId: launchSteps.stepId, state: launchSteps.state }).from(launchSteps);
  const out: LaunchProgress = {};
  for (const r of rows) if (r.stepId in LAUNCH_STEP_BY_ID && (r.state === "skipped" || r.state === "confirmed")) out[r.stepId as LaunchStepId] = r.state;
  return out;
}

export interface LaunchOverview {
  facts: LaunchFacts;
  progress: LaunchProgress;
  summary: LaunchSummary;
}

/** Everything `/setup` shows. Company settings managers only. */
export async function getLaunchOverview(actor: Actor): Promise<LaunchOverview> {
  authorize(actor, "settings.manage");
  const [facts, progress] = await Promise.all([gatherLaunchFacts(actor), loadLaunchProgress()]);
  return { facts, progress, summary: summarizeLaunch(facts, progress) };
}

/** Home: the launch card shows for Super Admins until setup is finished. Never throws. */
export async function launchCardSummary(actor: Actor): Promise<LaunchSummary | null> {
  if (actor.role !== "super_admin" || !actor.permissions.has("settings.manage")) return null;
  try {
    const { summary } = await getLaunchOverview(actor);
    return summary.finished ? null : summary;
  } catch {
    return null;
  }
}

/** "Skip for now", "I checked this", or back to following the data ("clear"). Saved for the whole company. */
export async function setLaunchStep(actor: Actor, stepId: LaunchStepId, choice: "skipped" | "confirmed" | "clear") {
  authorize(actor, "settings.manage");
  assertWritable(actor);
  const def = LAUNCH_STEP_BY_ID[stepId];
  if (!def) throw new DomainError("That setup step does not exist.");
  if (choice === "confirmed" && !def.confirmable) throw new DomainError("This step ticks itself when the data is there.");
  await db.transaction(async (tx) => {
    if (choice === "clear") await tx.delete(launchSteps).where(eq(launchSteps.stepId, stepId));
    else
      await tx
        .insert(launchSteps)
        .values({ stepId, state: choice, updatedBy: actor.employeeId })
        .onConflictDoUpdate({ target: launchSteps.stepId, set: { state: choice, updatedBy: actor.employeeId, updatedAt: new Date() } });
    await audit(actor, "launch.step.update", { type: "launch_step", id: stepId }, { choice }, { tx });
  });
  return { stepId, choice };
}

// ------------------------------------------------------------------ welcome emails (go live)

export interface WelcomeAudience {
  /** Active people who have never signed in (the actor excluded). */
  waiting: { id: string; name: string; email: string; welcomed: boolean }[];
}

/** Who a "Send welcome emails" press would reach. */
export async function welcomeAudience(actor: Actor): Promise<WelcomeAudience> {
  authorize(actor, "people.manage");
  const [rows, signedIn, welcomed] = await Promise.all([
    db
      .select({ id: employees.id, name: employees.displayName, email: employees.workEmail })
      .from(employees)
      .where(and(eq(employees.status, "active"), ne(employees.id, actor.employeeId)))
      .orderBy(employees.displayName),
    db
      .selectDistinct({ id: signInAttempts.employeeId })
      .from(signInAttempts)
      .where(and(eq(signInAttempts.outcome, "allowed"), isNotNull(signInAttempts.employeeId))),
    db.selectDistinct({ id: notifications.recipientId }).from(notifications).where(eq(notifications.type, WELCOME_TYPE)),
  ]);
  const inSet = new Set(signedIn.map((s) => s.id));
  const welcomedSet = new Set(welcomed.map((w) => w.id));
  return { waiting: rows.filter((r) => !inSet.has(r.id)).map((r) => ({ id: r.id, name: r.name, email: r.email, welcomed: welcomedSet.has(r.id) })) };
}

/**
 * The invitation: one welcome notification per person, emailed when email is enabled (the
 * notification router decides, so the development guard and quiet hours apply). `employeeIds` =
 * these people (the roster import); otherwise everyone active who has not signed in yet. At most one
 * per person per day.
 */
export async function sendWelcomeEmails(actor: Actor, opts: { employeeIds?: string[] } = {}): Promise<{ sent: number; skipped: number }> {
  authorize(actor, "people.manage");
  assertWritable(actor);
  const settings = await loadCompanySettings();
  const targetIds = opts.employeeIds?.length ? opts.employeeIds : (await welcomeAudience(actor)).waiting.map((w) => w.id);
  if (targetIds.length === 0) return { sent: 0, skipped: 0 };
  const people = await db
    .select({ id: employees.id, firstName: employees.firstName, lastName: employees.lastName, workName: employees.workName, displayName: employees.displayName, email: employees.workEmail })
    .from(employees)
    .where(and(inArray(employees.id, targetIds), eq(employees.status, "active")));
  const day = todayIn(actor.timezone);
  let sent = 0;
  for (const p of people) {
    if (p.id === actor.employeeId) continue;
    sent += await notify({
      to: [p.id],
      type: WELCOME_TYPE,
      title: `Welcome to ${settings.name}, ${workFirstName(p)}`,
      body: `${actor.name} invited you to the portal. Sign in with Google as ${p.email}. Your first steps take about 5 minutes.`,
      href: "/welcome",
      actorId: actor.employeeId,
      email: true,
      dedupeKey: `welcome:${day}`,
    });
  }
  await audit(actor, "people.welcome.send", { type: "welcome" }, { requested: targetIds.length, sent });
  return { sent, skipped: targetIds.length - sent };
}

// ------------------------------------------------------------------ first sign-in onboarding (everyone else)

export async function welcomeFacts(actor: Actor): Promise<WelcomeFacts> {
  const me = actor.employeeId;
  const [emp, ext, prefs, push, tours] = await Promise.all([
    db.select({ photo: employees.photoFileId, tz: employees.timezone }).from(employees).where(eq(employees.id, me)),
    db.select({ id: extensionGrants.id }).from(extensionGrants).where(and(eq(extensionGrants.employeeId, me), isNull(extensionGrants.revokedAt))).limit(1),
    db.select({ id: notificationPreferences.id }).from(notificationPreferences).where(eq(notificationPreferences.employeeId, me)).limit(1),
    db.select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(eq(pushSubscriptions.employeeId, me)).limit(1),
    db
      .select({ id: tourProgress.tourId })
      .from(tourProgress)
      .where(and(eq(tourProgress.employeeId, me), inArray(tourProgress.tourId, APP_TOUR_IDS), inArray(tourProgress.status, ["done", "dismissed"])))
      .limit(1),
  ]);
  return {
    hasPhoto: Boolean(emp[0]?.photo),
    timezone: emp[0]?.tz ?? actor.timezone,
    extensionConnected: ext.length > 0,
    alertsChosen: prefs.length > 0 || push.length > 0,
    extensionAllowed: allowedExtensionIds().length > 0,
    tourTaken: tours.length > 0,
  };
}

export interface MemberOnboardingState {
  facts: WelcomeFacts;
  done: WelcomeStepId[];
  /** Steps put off with "Skip for now" (shown with their own mark, never as done). */
  skipped: WelcomeStepId[];
  dismissed: boolean;
  completed: boolean;
}

export async function getMemberOnboarding(actor: Actor): Promise<MemberOnboardingState> {
  const [facts, [row]] = await Promise.all([welcomeFacts(actor), db.select().from(memberOnboarding).where(eq(memberOnboarding.employeeId, actor.employeeId))]);
  const { done, skipped } = parseWelcomeMarks(row?.done ?? []);
  return { facts, done, skipped, dismissed: Boolean(row?.dismissedAt), completed: Boolean(row?.completedAt) };
}

/** What the profile step shows: the person's own work name, title, photo and zone (never the legal name). */
export async function welcomeProfile(actor: Actor) {
  const [emp] = await db
    .select({ name: employees.displayName, designation: employees.designation, department: employees.department, photo: employees.photoFileId, timezone: employees.timezone })
    .from(employees)
    .where(eq(employees.id, actor.employeeId));
  return {
    name: emp?.name ?? actor.name,
    designation: emp?.designation ?? "",
    department: emp?.department ?? "",
    photoUrl: emp?.photo ? `/api/files/${emp.photo}/avatar` : null,
    timezone: emp?.timezone ?? actor.timezone,
  };
}

/**
 * Home: show the welcome card to someone who is not a Super Admin, until they finish or hide it.
 * Never throws (Home must not break).
 */
export async function welcomeCardState(actor: Actor): Promise<MemberOnboardingState | null> {
  if (actor.role === "super_admin" || actor.readOnly) return null;
  try {
    const s = await getMemberOnboarding(actor);
    if (s.dismissed || s.completed) return null;
    if (summarizeWelcome(s.facts, s.done, { keyboard: true, skipped: s.skipped }).finished) return null;
    return s;
  } catch {
    return null;
  }
}

/**
 * Home: has this person ever had the welcome steps (a `member_onboarding` row)? They then never get
 * the older Getting started list on Home as well (one onboarding surface). Never throws.
 */
export async function hasMemberOnboarding(actor: Actor): Promise<boolean> {
  try {
    const rows = await db.select({ id: memberOnboarding.employeeId }).from(memberOnboarding).where(eq(memberOnboarding.employeeId, actor.employeeId)).limit(1);
    return rows.length > 0;
  } catch {
    return false;
  }
}

/** Mark one step finished (or not), or hide / reopen the whole card. The person's own row only. */
export async function updateMemberOnboarding(actor: Actor, input: { step?: WelcomeStepId; done?: boolean; skipped?: boolean; dismissed?: boolean }) {
  assertWritable(actor);
  const current = await getMemberOnboarding(actor);
  const set = new Set<WelcomeStepId>(current.done);
  const skip = new Set<WelcomeStepId>(current.skipped);
  if (input.step) {
    // "Skip for now" (skipped: true), "Mark as not done" (done: false) or "Done" (default).
    set.delete(input.step);
    skip.delete(input.step);
    if (input.skipped) skip.add(input.step);
    else if (input.done !== false) set.add(input.step);
  }
  const doneIds = WELCOME_STEP_IDS.filter((s) => set.has(s));
  const skippedIds = WELCOME_STEP_IDS.filter((s) => skip.has(s));
  const done = [...doneIds, ...skippedIds.map((s) => `${SKIP_PREFIX}${s}`)];
  const finished = summarizeWelcome(current.facts, doneIds, { keyboard: true, skipped: skippedIds }).finished;
  const now = new Date();
  const dismissedAt = input.dismissed === undefined ? (current.dismissed ? now : null) : input.dismissed ? now : null;
  await db
    .insert(memberOnboarding)
    .values({ employeeId: actor.employeeId, done, dismissedAt, completedAt: finished ? now : null })
    .onConflictDoUpdate({
      target: memberOnboarding.employeeId,
      set: {
        done,
        completedAt: finished ? sql`coalesce(${memberOnboarding.completedAt}, now())` : null,
        ...(input.dismissed === undefined ? {} : { dismissedAt: input.dismissed ? now : null }),
        updatedAt: now,
      },
    });
  return { done: doneIds, skipped: skippedIds, finished };
}
