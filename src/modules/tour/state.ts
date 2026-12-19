/**
 * Tour state rules (pure, client-safe, unit-tested): which tours and steps a person sees, where a
 * tour resumes, what "Next", "Back", "Esc" and "Done" do, and which tour to suggest next.
 */
import type { TourAudience, TourDef, TourProgressEntry, TourProgressMap, TourStatus, TourStep } from "./types";

function allows(needs: readonly string[] | undefined, roles: readonly string[] | undefined, a: TourAudience, unless?: readonly string[]): boolean {
  if (roles && roles.length && !roles.includes(a.role)) return false;
  const perms = new Set(a.permissions);
  if (unless && unless.some((p) => perms.has(p))) return false;
  if (!needs || needs.length === 0) return true;
  return needs.some((p) => perms.has(p));
}

/** The steps of `tour` this person sees, in order. */
export function stepsFor(tour: TourDef, audience: TourAudience): TourStep[] {
  return tour.steps.filter((s) => allows(s.needs, s.roles, audience, s.unless));
}

/** Whether the tour is for this person at all (and has at least one step for them). */
export function tourVisible(tour: TourDef, audience: TourAudience): boolean {
  return allows(tour.needs, tour.roles, audience) && stepsFor(tour, audience).length > 0;
}

/**
 * Whether the tour has steps for someone holding `permissions`, ignoring role filters (the command
 * bar knows permissions only). Tours and steps that set `roles` are treated as hidden here.
 */
export function tourVisibleForPermissions(tour: TourDef, permissions: ReadonlySet<string>): boolean {
  const ok = (needs: readonly string[] | undefined, roles: readonly string[] | undefined, unless?: readonly string[]) =>
    !(roles && roles.length) && !(unless ?? []).some((p) => permissions.has(p)) && (!needs || needs.length === 0 || needs.some((p) => permissions.has(p)));
  return ok(tour.needs, tour.roles) && tour.steps.some((s) => ok(s.needs, s.roles, s.unless));
}

export function visibleTours(tours: readonly TourDef[], audience: TourAudience, kind?: TourDef["kind"]): TourDef[] {
  return tours.filter((t) => (!kind || t.kind === kind) && tourVisible(t, audience));
}

/** Clamp a stored step into the tour's current length (tours can change between releases). */
export function clampStep(step: number, total: number): number {
  if (!Number.isFinite(step) || total <= 0) return 0;
  return Math.min(Math.max(0, Math.trunc(step)), total - 1);
}

/** Where to start: a paused or running tour resumes at its step; anything else starts at 0. */
export function resumeIndex(entry: TourProgressEntry | undefined, total: number): number {
  if (!entry || entry.status === "done" || entry.status === "dismissed") return 0;
  const step = clampStep(entry.step, total);
  // Stopped on the last card (an older save): start again rather than reopen the goodbye.
  return step >= total - 1 ? 0 : step;
}

/** Help's label for one tour: "Start", "Resume · step 4 of 9" or "Done · take it again". */
export function tourStatusLabel(entry: TourProgressEntry | undefined, total: number): { label: string; done: boolean; inProgress: boolean } {
  if (entry?.status === "done") return { label: "Done", done: true, inProgress: false };
  if (entry && (entry.status === "paused" || entry.status === "active") && entry.step > 0 && entry.step < total - 1) {
    return { label: `Stopped at step ${clampStep(entry.step, total) + 1} of ${total}`, done: false, inProgress: true };
  }
  return { label: `${total} steps`, done: false, inProgress: false };
}

/* ------------------------------------------------------------------ the running tour */

export interface RunState {
  tourId: string;
  index: number;
  total: number;
}

export type TourCommand =
  | { type: "start"; tourId: string; total: number; index?: number }
  | { type: "next" }
  | { type: "back" }
  | { type: "go"; index: number }
  /** Esc, the close button, or leaving the tour's page: keep the place for later. */
  | { type: "exit" }
  /** "Not now" on an offer that was never started. */
  | { type: "dismiss"; tourId: string };

/** What to store after a command (null = nothing changes on the server). */
export interface PersistIntent {
  tourId: string;
  status: TourStatus;
  step: number;
}

export function reduceTour(run: RunState | null, cmd: TourCommand): { run: RunState | null; persist: PersistIntent | null } {
  switch (cmd.type) {
    case "start": {
      if (cmd.total <= 0) return { run, persist: null };
      const index = clampStep(cmd.index ?? 0, cmd.total);
      return { run: { tourId: cmd.tourId, index, total: cmd.total }, persist: { tourId: cmd.tourId, status: "active", step: index } };
    }
    case "next": {
      if (!run) return { run, persist: null };
      if (run.index >= run.total - 1) return { run: null, persist: { tourId: run.tourId, status: "done", step: run.total - 1 } };
      const index = run.index + 1;
      return { run: { ...run, index }, persist: { tourId: run.tourId, status: "active", step: index } };
    }
    case "back": {
      if (!run || run.index === 0) return { run, persist: null };
      const index = run.index - 1;
      return { run: { ...run, index }, persist: { tourId: run.tourId, status: "active", step: index } };
    }
    case "go": {
      if (!run) return { run, persist: null };
      const index = clampStep(cmd.index, run.total);
      return { run: { ...run, index }, persist: { tourId: run.tourId, status: "active", step: index } };
    }
    case "exit": {
      if (!run) return { run, persist: null };
      // Closing the last card is finishing: there is nothing left to resume.
      if (run.index >= run.total - 1) return { run: null, persist: { tourId: run.tourId, status: "done", step: run.index } };
      return { run: null, persist: { tourId: run.tourId, status: "paused", step: run.index } };
    }
    case "dismiss":
      return { run, persist: { tourId: cmd.tourId, status: "dismissed", step: 0 } };
  }
}

/** Apply a persist intent to the local copy of the progress map. */
export function applyPersist(progress: TourProgressMap, p: PersistIntent, now = new Date()): TourProgressMap {
  // A finished tour stays finished when someone only peeks at it again and leaves.
  const prev = progress[p.tourId];
  const status: TourStatus = prev?.status === "done" && (p.status === "paused" || p.status === "dismissed") ? "done" : p.status;
  return { ...progress, [p.tourId]: { status, step: p.step, updatedAt: now.toISOString() } };
}

/* ------------------------------------------------------------------ suggestions */

/** The first app tour for this person that is not done (the one "Take the tour" starts). */
export function suggestedTour(tours: readonly TourDef[], audience: TourAudience, progress: TourProgressMap): TourDef | null {
  const list = visibleTours(tours, audience, "app");
  return list.find((t) => progress[t.id]?.status !== "done") ?? list[0] ?? null;
}

/** The app tour that follows `tourId` for this person and is not done yet. */
export function nextTourAfter(tours: readonly TourDef[], tourId: string, audience: TourAudience, progress: TourProgressMap): TourDef | null {
  const list = visibleTours(tours, audience, "app");
  const i = list.findIndex((t) => t.id === tourId);
  if (i < 0) return null;
  return list.slice(i + 1).find((t) => progress[t.id]?.status !== "done" && t.id !== tourId) ?? null;
}

/** First-run offer: never touched any app tour, or left the welcome tour part-way. */
export function shouldOfferWelcome(tours: readonly TourDef[], audience: TourAudience, progress: TourProgressMap): TourDef | null {
  const first = visibleTours(tours, audience, "app")[0];
  if (!first) return null;
  const entry = progress[first.id];
  if (!entry) return first;
  return null;
}

/** `/payroll/runs/*` matches `/payroll/runs/abc` (one segment per `*`), never deeper pages. */
export function matchPage(pattern: string, pathname: string): boolean {
  const a = pattern.split("/").filter(Boolean);
  const b = pathname.split("?")[0]!.split("/").filter(Boolean);
  if (a.length !== b.length) return false;
  return a.every((seg, i) => seg === "*" || seg === b[i]);
}

/** The page tour to offer on this page: for this person, and never offered (or started) before. */
export function pageTourFor(tours: readonly TourDef[], pathname: string, audience: TourAudience, progress: TourProgressMap): TourDef | null {
  return visibleTours(tours, audience, "page").find((t) => t.page && matchPage(t.page, pathname) && !progress[t.id]) ?? null;
}

/** Parse what the server sends (or a stale browser copy) into a clean map. */
export function normaliseProgress(raw: unknown): TourProgressMap {
  const out: TourProgressMap = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const e = v as Partial<TourProgressEntry>;
    if (e.status !== "active" && e.status !== "paused" && e.status !== "done" && e.status !== "dismissed") continue;
    out[id] = { status: e.status, step: typeof e.step === "number" ? Math.max(0, Math.trunc(e.step)) : 0, updatedAt: typeof e.updatedAt === "string" ? e.updatedAt : new Date(0).toISOString() };
  }
  return out;
}
