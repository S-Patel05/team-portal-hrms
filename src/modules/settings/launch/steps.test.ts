/** Launch checklist and welcome steps: which step is done, skipped or next (pure rules). */
import { describe, expect, it } from "vitest";
import { LAUNCH_STEPS, LAUNCH_STEP_BY_ID, canActOnStep, minutesLabel, quickSuggestions, summarizeLaunch, type LaunchFacts } from "./steps";
import { parseWelcomeMarks, summarizeWelcome, type WelcomeFacts } from "./welcome-steps";

/** A brand-new company: only the two Super Admins, nothing configured. */
function cleanCompany(): LaunchFacts {
  return {
    company: { logo: false, saved: false, name: "Example Co", timeZones: ["America/New_York"], defaultTimezone: "America/New_York", baseCurrency: "USD", payoutCurrency: null, workWeek: [1, 2, 3, 4, 5] },
    brand: { published: false, draft: false },
    schedule: { shifts: 0, defaultShift: null, changedByPerson: false },
    holidays: { calendars: 2, thisYear: 28, provisional: 4, changedByPerson: false },
    leave: { types: 4, policies: 4, changedByPerson: false },
    teams: { teams: 0, teamTypes: 0 },
    people: { active: 2, others: 0 },
    // Ravi M is on payroll; the Owner is not.
    payroll: { withSalary: 0, active: 1 },
    finance: { accounts: 0 },
    ai: { credentials: 0, working: 0 },
    email: { sending: false, configured: false, lastTestOk: null, devMode: false },
    google: { configured: true, redirectUri: "https://portal.example.com/api/auth/callback/google", googleSignIns: 0 },
    extension: { allowedIds: 0, connected: 0, zipAvailable: false },
    golive: { others: 0, signedIn: 0, welcomed: 0 },
  };
}

const stateOf = (s: ReturnType<typeof summarizeLaunch>, id: string) => s.steps.find((x) => x.id === id)!.state;

describe("launch checklist", () => {
  it("has the 14 steps in the agreed order, each with why, time and a page", () => {
    expect(LAUNCH_STEPS.map((s) => s.id)).toEqual(["company", "brand", "schedule", "holidays", "leave", "teams", "people", "payroll", "finance", "ai", "email", "google", "extension", "golive"]);
    for (const s of LAUNCH_STEPS) {
      expect(s.why.length).toBeGreaterThan(20);
      expect(s.minutes).toBeGreaterThan(0);
      expect(s.href.startsWith("/")).toBe(true);
    }
  });

  it("a clean company has every step to do, starting with step 1", () => {
    const s = summarizeLaunch(cleanCompany(), {});
    expect(s.done).toBe(0);
    expect(s.skipped).toBe(0);
    expect(s.next).toBe("company");
    expect(s.finished).toBe(false);
    expect(s.minutesLeft).toBe(LAUNCH_STEPS.reduce((m, x) => m + x.minutes, 0));
    expect(s.steps.map((x) => x.number)).toEqual(Array.from({ length: 14 }, (_, i) => i + 1));
  });

  it("seeded defaults do not tick review steps: a person must check them", () => {
    const f = cleanCompany();
    // Holidays and leave policies exist (seeded), but nobody has looked at them yet.
    expect(stateOf(summarizeLaunch(f, {}), "holidays")).toBe("todo");
    expect(stateOf(summarizeLaunch(f, {}), "leave")).toBe("todo");
    expect(stateOf(summarizeLaunch(f, { holidays: "confirmed", leave: "confirmed" }), "holidays")).toBe("done");
    // ...or changed them.
    f.leave.changedByPerson = true;
    expect(stateOf(summarizeLaunch(f, {}), "leave")).toBe("done");
  });

  it("steps tick themselves when their data exists", () => {
    const f = cleanCompany();
    f.company.logo = true;
    f.company.saved = true;
    f.brand.published = true;
    f.teams.teams = 3;
    f.people.others = 5;
    f.finance.accounts = 2;
    f.ai.credentials = 1;
    f.ai.working = 1;
    f.email = { sending: true, configured: true, lastTestOk: true, devMode: false };
    f.google.googleSignIns = 1;
    f.extension.connected = 1;
    const s = summarizeLaunch(f, {});
    for (const id of ["company", "brand", "teams", "people", "finance", "ai", "email", "google", "extension"]) expect(stateOf(s, id)).toBe("done");
    expect(s.steps.filter((x) => x.state === "done").every((x) => x.auto)).toBe(true);
  });

  it("payroll needs a salary for everyone on payroll and a person checking the slip settings", () => {
    const f = cleanCompany();
    f.payroll = { withSalary: 1, active: 1 }; // Ravi M's salary from setup: not enough on its own
    expect(stateOf(summarizeLaunch(f, {}), "payroll")).toBe("todo");
    f.payroll = { withSalary: 1, active: 3 };
    let s = summarizeLaunch(f, { payroll: "confirmed" });
    expect(stateOf(s, "payroll")).toBe("todo");
    expect(s.steps.find((x) => x.id === "payroll")!.confirmBlocked).toBe("Add a salary for 2 more people first.");
    f.payroll = { withSalary: 3, active: 3 };
    s = summarizeLaunch(f, { payroll: "confirmed" });
    expect(stateOf(s, "payroll")).toBe("done");
    expect(s.steps.find((x) => x.id === "payroll")!.status).toBe("Everyone on payroll has a salary (3), and you checked the slip settings.");
  });

  it("a step ticked by 'I checked this' says so in its status", () => {
    const f = cleanCompany();
    f.company.logo = true; // details never saved
    const s = summarizeLaunch(f, { company: "confirmed" });
    expect(stateOf(s, "company")).toBe("done");
    expect(s.steps.find((x) => x.id === "company")!.status).toBe("You checked the company details. The logo is in.");
  });

  it("half-done data does not tick a step", () => {
    const f = cleanCompany();
    f.company.logo = true; // details never saved
    f.ai.credentials = 1; // added but never worked
    f.email = { sending: true, configured: true, lastTestOk: false, devMode: false };
    f.google.configured = false;
    f.brand.draft = true;
    const s = summarizeLaunch(f, {});
    for (const id of ["company", "ai", "email", "google", "brand"]) expect(stateOf(s, id)).toBe("todo");
  });

  it("'I checked this' only counts on steps that review defaults", () => {
    const s = summarizeLaunch(cleanCompany(), { teams: "confirmed", schedule: "confirmed" });
    expect(stateOf(s, "teams")).toBe("todo");
    expect(stateOf(s, "schedule")).toBe("done");
    expect(LAUNCH_STEPS.filter((x) => x.confirmable).map((x) => x.id)).toEqual(["company", "schedule", "holidays", "leave", "payroll", "golive"]);
  });

  it("skipped steps leave the to-do list, and data wins over a skip", () => {
    const f = cleanCompany();
    let s = summarizeLaunch(f, { company: "skipped", brand: "skipped" });
    expect(stateOf(s, "company")).toBe("skipped");
    expect(s.skipped).toBe(2);
    expect(s.next).toBe("schedule");
    f.brand.published = true;
    s = summarizeLaunch(f, { company: "skipped", brand: "skipped" });
    expect(stateOf(s, "brand")).toBe("done");
    expect(s.skipped).toBe(1);
  });

  it("is finished when nothing is left to do, even with skips", () => {
    const progress = Object.fromEntries(LAUNCH_STEPS.map((x) => [x.id, "skipped"]));
    const s = summarizeLaunch(cleanCompany(), progress);
    expect(s.finished).toBe(true);
    expect(s.next).toBeNull();
    expect(s.minutesLeft).toBe(0);
  });

  it("go live ticks when every teammate was welcomed or signed in", () => {
    const f = cleanCompany();
    f.golive = { others: 3, signedIn: 1, welcomed: 2 };
    expect(stateOf(summarizeLaunch(f, {}), "golive")).toBe("todo");
    f.golive.welcomed = 3;
    expect(stateOf(summarizeLaunch(f, {}), "golive")).toBe("done");
    // Nobody to invite is not "live".
    expect(stateOf(summarizeLaunch(cleanCompany(), {}), "golive")).toBe("todo");
  });

  it("status sentences say what is true in plain words", () => {
    const f = cleanCompany();
    expect(LAUNCH_STEP_BY_ID.holidays.status(f)).toBe("2 calendars with 28 holidays in the next 12 months, 4 still provisional.");
    expect(LAUNCH_STEP_BY_ID.payroll.status(f)).toBe("0 of 1 person on payroll has a salary on file. Then check the slip's signatory and footer.");
    expect(LAUNCH_STEP_BY_ID.extension.status(f)).toContain("EXTENSION_IDS");
    f.email.devMode = true;
    expect(LAUNCH_STEP_BY_ID.email.status(f)).toContain("Development mode");
  });

  it("quick launch suggestions point at what is still open, three at most", () => {
    const clean = quickSuggestions(summarizeLaunch(cleanCompany(), {}));
    expect(clean.map((s) => s.id)).toEqual(["roster-first", "leave-before-requests", "holidays-before-leave"]);
    const f = cleanCompany();
    f.people.others = 4;
    f.leave.changedByPerson = true;
    f.holidays.changedByPerson = true;
    const later = quickSuggestions(summarizeLaunch(f, {}));
    expect(later.map((s) => s.id)).toEqual(["test-email", "google-before-invite", "salaries-before-payroll"]);
    expect(later.every((s) => s.minutes > 0)).toBe(true);
  });

  it("only people with the step's permission can act on it", () => {
    expect(canActOnStep(LAUNCH_STEP_BY_ID.payroll, ["settings.manage", "people.manage"])).toBe(false);
    expect(canActOnStep(LAUNCH_STEP_BY_ID.payroll, new Set(["compensation.manage"]))).toBe(true);
    expect(canActOnStep(LAUNCH_STEP_BY_ID.ai, new Map([["vault.manage", "org"]]))).toBe(true);
  });

  it("time labels read naturally", () => {
    expect(minutesLabel(1)).toBe("About 1 minute");
    expect(minutesLabel(45)).toBe("About 45 minutes");
    expect(minutesLabel(60)).toBe("About 1 hour");
    expect(minutesLabel(65)).toBe("About 1 hour 5 minutes");
  });
});

describe("welcome steps (first sign-in)", () => {
  const facts: WelcomeFacts = { hasPhoto: false, timezone: "Asia/Karachi", extensionConnected: false, alertsChosen: false };

  it("five steps on a keyboard device, four on a phone (no shortcuts)", () => {
    expect(summarizeWelcome(facts, []).steps.map((s) => s.id)).toEqual(["profile", "alerts", "extension", "shortcuts", "tour"]);
    expect(summarizeWelcome(facts, [], { keyboard: false }).steps.map((s) => s.id)).toEqual(["profile", "alerts", "extension", "tour"]);
  });

  it("ticks from what the person did, or from facts", () => {
    let s = summarizeWelcome(facts, ["profile"]);
    expect(s.done).toBe(1);
    expect(s.next).toBe("alerts");
    s = summarizeWelcome({ ...facts, alertsChosen: true, extensionConnected: true }, ["profile"]);
    expect(s.done).toBe(3);
    expect(s.next).toBe("shortcuts");
  });

  it("is finished when every visible step is done", () => {
    expect(summarizeWelcome(facts, ["profile", "alerts", "extension", "tour"], { keyboard: false }).finished).toBe(true);
    expect(summarizeWelcome(facts, ["profile", "alerts", "extension", "tour"], { keyboard: true }).finished).toBe(false);
  });

  it("a skipped step is not counted as done, but no longer blocks finishing", () => {
    const s = summarizeWelcome(facts, ["profile", "alerts", "tour"], { keyboard: false, skipped: ["extension"] });
    expect(s.done).toBe(3);
    expect(s.skipped).toBe(1);
    expect(s.steps.find((x) => x.id === "extension")).toEqual({ id: "extension", done: false, skipped: true });
    expect(s.finished).toBe(true);
  });

  it("leaves out the Chrome extension when the server allows no extension", () => {
    expect(summarizeWelcome({ ...facts, extensionAllowed: false }, []).steps.map((s) => s.id)).toEqual(["profile", "alerts", "shortcuts", "tour"]);
    expect(summarizeWelcome({ ...facts, extensionAllowed: true }, []).steps.map((s) => s.id)).toContain("extension");
  });

  it("the tour step ticks when a tour was finished or declined, not when it starts", () => {
    expect(summarizeWelcome(facts, []).steps.find((s) => s.id === "tour")!.done).toBe(false);
    expect(summarizeWelcome({ ...facts, tourTaken: true }, []).steps.find((s) => s.id === "tour")!.done).toBe(true);
  });

  it("reads skipped steps from the stored list", () => {
    expect(parseWelcomeMarks(["profile", "skip:extension", "skip:nope", "tour"])).toEqual({ done: ["profile", "tour"], skipped: ["extension"] });
  });
});

describe("company time zones in the launch checklist", () => {
  it("asks for the zones until they are chosen: not done, and the check is blocked", () => {
    const f = cleanCompany();
    f.company.logo = true;
    f.company.saved = true;
    f.company.timeZones = [];
    f.company.defaultTimezone = "UTC";
    const step = summarizeLaunch(f, {}).steps.find((x) => x.id === "company")!;
    expect(step.state).toBe("todo");
    expect(step.status).toMatch(/Choose the time zones/);
    expect(LAUNCH_STEP_BY_ID.company.confirmBlocked?.(f)).toMatch(/time zones/);
    f.company.timeZones = ["Europe/London", "Asia/Kolkata"];
    const done = summarizeLaunch(f, {}).steps.find((x) => x.id === "company")!;
    expect(done.state).toBe("done");
    expect(done.status).toContain("Europe/London and Asia/Kolkata");
  });
});
