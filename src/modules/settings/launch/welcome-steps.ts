/**
 * First sign-in onboarding (`/welcome`) for everyone who is not launching the company: five short
 * steps, each about a minute. CLIENT-SAFE and pure: the server passes the facts it knows (a photo, a
 * connected browser, alert choices) and the step ids the person already finished or skipped.
 */
export const WELCOME_STEP_IDS = ["profile", "alerts", "extension", "shortcuts", "tour"] as const;
export type WelcomeStepId = (typeof WELCOME_STEP_IDS)[number];

export function isWelcomeStepId(v: unknown): v is WelcomeStepId {
  return typeof v === "string" && (WELCOME_STEP_IDS as readonly string[]).includes(v);
}

export interface WelcomeFacts {
  hasPhoto: boolean;
  /** The person's saved IANA time zone. */
  timezone: string;
  /** the Chrome extension is connected on at least one browser. */
  extensionConnected: boolean;
  /** The person changed a notification setting or turned on alerts on a device. */
  alertsChosen: boolean;
  /**
   * The server allows the Chrome extension (EXTENSION_IDS is set). When false the extension step is
   * left out: nobody can connect a browser yet, so asking would only send people to their admin.
   * Omitted = allowed.
   */
  extensionAllowed?: boolean;
  /** The person finished an app tour, or said "Not now" to it (the tour step ticks itself). */
  tourTaken?: boolean;
}

/** The `done` list stores a skipped step as `skip:<id>` (one column, no migration). */
export const SKIP_PREFIX = "skip:";

export interface WelcomeStepDef {
  id: WelcomeStepId;
  title: string;
  why: string;
  minutes: number;
  /** Hidden on touch-only devices (keyboard shortcuts). */
  keyboardOnly?: boolean;
  /** Done from the facts alone (no button press needed). */
  autoDone?: (f: WelcomeFacts) => boolean;
  /** Left out entirely when this is true (nothing the person could do yet). */
  hidden?: (f: WelcomeFacts) => boolean;
}

export const WELCOME_STEPS: WelcomeStepDef[] = [
  { id: "profile", title: "Check your profile, photo and time zone", why: "Colleagues see your photo. Times and reminders use your time zone.", minutes: 2 },
  { id: "alerts", title: "Choose your alerts", why: "Pick what reaches you by email or on this device.", minutes: 1, autoDone: (f) => f.alertsChosen },
  {
    id: "extension",
    title: "Add the Chrome extension",
    why: "Clock in and see requests from your browser toolbar.",
    minutes: 2,
    autoDone: (f) => f.extensionConnected,
    hidden: (f) => f.extensionAllowed === false && !f.extensionConnected,
  },
  { id: "shortcuts", title: "Learn 3 shortcuts", why: "Move around the portal without the mouse.", minutes: 1, keyboardOnly: true },
  { id: "tour", title: "Take the tour", why: "A short walk through the pages you will use every day.", minutes: 2, autoDone: (f) => Boolean(f.tourTaken) },
];

export interface WelcomeSummary {
  /** `done`: really done (by a press or by the facts). `skipped`: put off with "Skip for now". */
  steps: { id: WelcomeStepId; done: boolean; skipped: boolean }[];
  done: number;
  skipped: number;
  total: number;
  next: WelcomeStepId | null;
  /** Every step is done or skipped. */
  finished: boolean;
}

/** Split the stored list into finished and skipped step ids (unknown entries are dropped). */
export function parseWelcomeMarks(raw: readonly string[]): { done: WelcomeStepId[]; skipped: WelcomeStepId[] } {
  const done = new Set<string>();
  const skipped = new Set<string>();
  for (const v of raw) {
    if (v.startsWith(SKIP_PREFIX)) skipped.add(v.slice(SKIP_PREFIX.length));
    else done.add(v);
  }
  return { done: WELCOME_STEP_IDS.filter((s) => done.has(s)), skipped: WELCOME_STEP_IDS.filter((s) => skipped.has(s) && !done.has(s)) };
}

/** Pure: which steps are done or skipped for this person on this device. */
export function summarizeWelcome(
  facts: WelcomeFacts,
  finished: readonly string[],
  opts: { keyboard: boolean; skipped?: readonly string[] } = { keyboard: true },
): WelcomeSummary {
  const marked = new Set(finished);
  const skippedIds = new Set(opts.skipped ?? []);
  const steps = WELCOME_STEPS.filter((s) => (opts.keyboard || !s.keyboardOnly) && !s.hidden?.(facts)).map((s) => {
    const done = marked.has(s.id) || Boolean(s.autoDone?.(facts));
    return { id: s.id, done, skipped: !done && skippedIds.has(s.id) };
  });
  const open = steps.filter((s) => !s.done && !s.skipped);
  const done = steps.filter((s) => s.done).length;
  return { steps, done, skipped: steps.filter((s) => s.skipped).length, total: steps.length, next: open[0]?.id ?? null, finished: open.length === 0 };
}
