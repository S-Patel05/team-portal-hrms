/** Roster import parser and validator (Launch step 7): pure rules, no database. */
import { describe, expect, it } from "vitest";
import {
  ROSTER_COLUMNS,
  csvCell,
  isFormulaLike,
  leadsMainTeam,
  legalNameProblem,
  orderForCreate,
  parseCsv,
  parseStartDate,
  parseTimeZone,
  parseUsd,
  readRosterTable,
  rosterExampleRow,
  rosterProblemsCsv,
  rosterTemplateCsv,
  validateRoster,
  type RosterCell,
  type RosterContext,
} from "./roster";

const HEAD = ROSTER_COLUMNS.map((c) => c.header);

/** One roster row from a partial object (column header → value). */
function row(v: Partial<Record<(typeof HEAD)[number], string>>): string[] {
  return HEAD.map((h) => v[h] ?? "");
}

const base = {
  "Legal first name": "Nora",
  "Legal last name": "Castillo",
  "Work email": "nora@example.com",
  "Job title": "Team Lead",
  Department: "Technical Delivery",
  "Start date": "2026-01-15",
};

function ctx(over: Partial<RosterContext> = {}): RosterContext {
  return {
    domain: "example.com",
    defaultTimezone: "Asia/Karachi",
    existingWorkEmails: new Set(["morgan@example.com", "ravi@example.com"]),
    existingAlternateEmails: new Set(["ravipersonal@gmail.com"]), // stored normalized, like sign-in
    existingCodes: new Set(["EMP-001", "EMP-002"]),
    managers: new Map([
      ["morgan@example.com", { id: "m1", name: "Morgan Hale" }],
      ["ravi@example.com", { id: "m2", name: "Ravi M" }],
    ]),
    teams: new Map([["delivery", { id: "t1", name: "Delivery" }]]),
    assignableRoles: ["super_admin", "admin", "manager", "team_lead", "employee"],
    canSetSalary: true,
    createMissingTeams: true,
    ...over,
  };
}

const check = (rows: RosterCell[][], c: RosterContext = ctx()) => validateRoster(readRosterTable([HEAD, ...rows]), c);
const messages = (p: ReturnType<typeof check>, line = 2) => p.rows.find((r) => r.line === line)!.errors.map((e) => `${e.field}: ${e.message}`);

describe("CSV reading", () => {
  it("handles quotes, doubled quotes, line breaks in quotes, CRLF and a BOM", () => {
    const text = '\uFEFFName,Note\r\n"Fischer, Leah","She said ""hi""\nthen left"\r\nTobias,plain\r\n';
    expect(parseCsv(text)).toEqual([
      ["Name", "Note"],
      ["Fischer, Leah", 'She said "hi"\nthen left'],
      ["Tobias", "plain"],
    ]);
  });

  it("reads semicolon and tab files (European Excel)", () => {
    expect(parseCsv("a;b;c\n1;2;3")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("maps headings by name or common alias, in any order, and ignores unknown ones", () => {
    const t = readRosterTable([
      ["Email", "First Name", "Surname", "Designation", "Dept", "Joining date", "Shoe size"],
      ["ivy@example.com", "Ivy", "Hassan", "Designer", "Design", "2026-02-01", "40"],
      ["", "", "", "", "", "", ""],
    ]);
    expect(t.fileErrors).toEqual([]);
    expect(t.ignored).toEqual(["Shoe size"]);
    expect(t.records).toHaveLength(1);
    expect(t.records[0]).toMatchObject({ line: 2, values: { workEmail: "ivy@example.com", legalFirstName: "Ivy", legalLastName: "Hassan", startDate: "2026-02-01" } });
  });

  it("names missing required columns and refuses empty files", () => {
    expect(readRosterTable([["Work email", "Legal first name"]]).fileErrors[0]).toBe("Missing columns: Legal last name, Job title, Department, Start date. Use the template's headings.");
    expect(readRosterTable([]).fileErrors[0]).toMatch(/empty/);
    expect(readRosterTable([HEAD]).fileErrors[0]).toMatch(/no people/);
  });

  it("turns Excel dates into calendar dates that never shift", () => {
    const t = readRosterTable([HEAD, row({ ...base, "Start date": "" }).map((v, i) => (HEAD[i] === "Start date" ? new Date(Date.UTC(2026, 0, 1)) : v))]);
    expect(t.records[0]!.values.startDate).toBe("2026-01-01");
  });

  it("refuses more than 500 people at once", () => {
    const many = Array.from({ length: 501 }, (_, i) => row({ ...base, "Work email": `p${i}@example.com` }));
    expect(readRosterTable([HEAD, ...many]).fileErrors.at(-1)).toMatch(/at most 500/);
  });
});

describe("formula injection", () => {
  it("knows what a spreadsheet would run", () => {
    for (const v of ["=1+1", "+92300", "-2+3", "@SUM(A1)", "\t=cmd", "\r=x", "  =HYPERLINK()"]) expect(isFormulaLike(v)).toBe(true);
    for (const v of ["Leah", "1000", "a=b", "O'Brien", ""]) expect(isFormulaLike(v)).toBe(false);
  });

  it("refuses formula cells in any column, naming the column", () => {
    const p = check([row({ ...base, "Legal first name": '=HYPERLINK("http://evil","x")', "Job title": "@SUM(1)", "Monthly salary": "-1000" })]);
    expect(p.ready).toBe(false);
    const m = messages(p);
    expect(m.some((x) => x.startsWith("legalFirstName:") && x.includes("Formulas are not allowed"))).toBe(true);
    expect(m.some((x) => x.startsWith("title:"))).toBe(true);
    expect(m.some((x) => x.startsWith("salaryUsd:"))).toBe(true);
    expect(p.rows[0]!.person).toBeNull();
  });

  it("refuses hidden control characters", () => {
    expect(messages(check([row({ ...base, Department: "Deli\u0007very" })]))).toEqual(['department: Has hidden characters. Retype it.']);
  });

  it("escapes everything it writes back out", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("-2")).toBe("'-2");
    expect(csvCell('a "quoted", value')).toBe('"a ""quoted"", value"');
    expect(csvCell(-2)).toBe("-2"); // numbers are numbers
    const p = check([row({ ...base, "Legal first name": "=cmd|' /C calc'!A0" })]);
    const out = rosterProblemsCsv(p);
    expect(out).not.toMatch(/(^|,)=/m);
    expect(out.split("\r\n")[0]).toBe("Line,Column,Problem");
  });

  it("the CSV template is the headings only (no sample person to import by mistake)", () => {
    const lines = rosterTemplateCsv().trim().split("\r\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(HEAD.join(","));
  });

  it("refuses the example person even with other fields edited (no dummy people)", () => {
    const example = rosterExampleRow("example.com");
    const exact = validateRoster(readRosterTable([HEAD, example]), ctx());
    expect(exact.ready).toBe(false);
    expect(exact.rows[0]!.errors.map((e) => e.message)).toContain("This is the example row from the template. Delete it, then check the file again.");
    const edited = example.map((v, i) => (HEAD[i] === "Job title" ? "Team Lead Delivery" : HEAD[i] === "Monthly salary" ? "1200" : v));
    const p = validateRoster(readRosterTable([HEAD, edited]), ctx());
    expect(p.ready).toBe(false);
    expect(p.rows[0]!.errors.map((e) => e.message)).toContain("This is the example row from the template. Delete it, then check the file again.");
  });

  it("a negative salary says so (not the formula message)", () => {
    const p = check([row({ ...base, "Monthly salary": "-500" })]);
    expect(p.rows[0]!.errors.map((e) => e.message)).toEqual(["A salary cannot be negative. Enter the monthly amount in the company's base currency, like 1000."]);
  });

  it("new teams without a Team Lead or Manager on them are listed", () => {
    const p = check([row({ ...base, Teams: "Support; QA", Role: "Team Lead" })], ctx({ createMissingTeams: true }));
    expect(p.teamsToCreate).toEqual(["Support", "QA"]);
    expect(p.teamsWithoutLead).toEqual(["QA"]);
    expect(leadsMainTeam(p.rows[0]!.person!)).toBe(true);
  });
});

describe("legal names", () => {
  it("accepts real names, including non-English letters, apostrophes and hyphens", () => {
    for (const n of ["Rohan", "Mehta", "O'Brien", "Zoë", "Abdul-Rahman", "St. John", "محمد", "Ng"]) expect(legalNameProblem(n, "first")).toBeNull();
  });

  it("refuses numbers, emails, placeholders and symbols", () => {
    expect(legalNameProblem("", "first")).toMatch(/as on the CNIC or passport/);
    expect(legalNameProblem("Leah2", "first")).toMatch(/cannot contain numbers/);
    expect(legalNameProblem("leah@x.com", "last")).toMatch(/email address/);
    expect(legalNameProblem("TBD", "last")).toMatch(/placeholder/);
    expect(legalNameProblem("n/a", "last")).toMatch(/placeholder/);
    expect(legalNameProblem("Fischer!", "last")).toMatch(/letters only/);
    expect(legalNameProblem("x".repeat(61), "first")).toMatch(/60 characters/);
  });

  it("warns (not blocks) when the legal name is in capitals", () => {
    const p = check([row({ ...base, "Legal first name": "LEAH", "Legal last name": "RAZA" })]);
    expect(p.ready).toBe(true);
    expect(p.rows[0]!.warnings[0]!.message).toMatch(/capitals/);
  });

  it("keeps the legal name and the work name apart", () => {
    const p = check([row({ ...base, "Legal first name": "Rohan", "Legal last name": "Mehta", "Work name": "Ravi M", "Work email": "ravi2@example.com" })]);
    expect(p.rows[0]!.person).toMatchObject({ firstName: "Rohan", lastName: "Mehta", workName: "Ravi M" });
  });
});

describe("emails", () => {
  it("finds duplicate work emails in the file (any case) and in the portal", () => {
    const p = check([row(base), row({ ...base, "Work email": "NORA@example.com" }), row({ ...base, "Work email": "ravi@example.com" })]);
    expect(messages(p, 2)).toEqual([]);
    expect(messages(p, 3)).toEqual(["workEmail: Same work email as line 2."]);
    expect(messages(p, 4)).toEqual(["workEmail: Someone in the portal already has this email."]);
  });

  it("requires the company domain for work emails", () => {
    expect(messages(check([row({ ...base, "Work email": "leah@gmail.com" })]))[0]).toMatch(/Use an @example.com address/);
    expect(messages(check([row({ ...base, "Work email": "not-an-email" })]))[0]).toMatch(/is not an email address/);
  });

  it("checks alternate Google emails against everything", () => {
    const p = check([
      row({ ...base, "Alternate Google email": "leah.r@gmail.com" }),
      row({ ...base, "Work email": "b@example.com", "Alternate Google email": "LeahR@googlemail.com" }),
      row({ ...base, "Work email": "c@example.com", "Alternate Google email": "ravi.personal@gmail.com" }),
      row({ ...base, "Work email": "d@example.com", "Alternate Google email": "x@example.com" }),
      row({ ...base, "Work email": "e@example.com", "Alternate Google email": "b@example.com" }),
      row({ ...base, "Work email": "f@example.com", "Alternate Google email": "f@example.com" }),
    ]);
    expect(messages(p, 2)).toEqual([]);
    expect(messages(p, 3)).toEqual(["alternateEmail: Same alternate email as line 2."]);
    expect(messages(p, 4)).toEqual(["alternateEmail: This email already signs in to the portal for someone."]);
    expect(messages(p, 5)[0]).toMatch(/personal Google account/);
    expect(messages(p, 6)[0]).toMatch(/personal Google account|work email on line 3/);
    expect(messages(p, 7)[0]).toMatch(/same as the work email/);
  });
});

describe("managers", () => {
  it("accepts managers in the portal or in the same file, and orders managers first", () => {
    const p = check([
      row({ ...base, "Work email": "ivy@example.com", "Manager email": "nora@example.com" }),
      row({ ...base, "Manager email": "Ravi@Example.com" }),
    ]);
    expect(p.ready).toBe(true);
    const order = orderForCreate(p.rows.map((r) => r.person!)).map((x) => x.workEmail);
    expect(order).toEqual(["nora@example.com", "ivy@example.com"]);
  });

  it("refuses unknown managers, self-reporting and loops", () => {
    expect(messages(check([row({ ...base, "Manager email": "ghost@example.com" })]))[0]).toMatch(/No one in the portal or in this file has this email/);
    expect(messages(check([row({ ...base, "Manager email": "nora@example.com" })]))[0]).toMatch(/cannot report to themselves/);
    const loop = check([
      row({ ...base, "Work email": "a@example.com", "Manager email": "b@example.com" }),
      row({ ...base, "Work email": "b@example.com", "Manager email": "a@example.com" }),
    ]);
    expect(loop.ready).toBe(false);
    expect(messages(loop, 2)[0]).toMatch(/loop/);
  });

  it("blocks a report whose in-file manager has problems", () => {
    const p = check([row({ ...base, "Legal first name": "TBD" }), row({ ...base, "Work email": "ivy@example.com", "Manager email": "nora@example.com" })]);
    expect(messages(p, 3)).toEqual(["managerEmail: The manager on line 2 has problems. Fix that line first."]);
  });
});

describe("other columns", () => {
  it("fills sensible defaults for blank optional columns", () => {
    const p = check([row(base)]);
    expect(p.rows[0]!.person).toMatchObject({ role: "employee", employmentType: "full_time", workLocation: "remote", timezone: "Asia/Karachi", teams: [], employeeCode: null, salaryUsd: null });
  });

  it("reads friendly words for role, type, location and zone", () => {
    const p = check([row({ ...base, Role: "Team Lead", "Employment type": "Contractor", Location: "Hybrid", "Time zone": "US Eastern", "Employee ID": "emp-010" })]);
    expect(p.rows[0]!.person).toMatchObject({ role: "team_lead", employmentType: "contract", workLocation: "hybrid", timezone: "America/New_York", employeeCode: "EMP-010" });
  });

  it("refuses roles the importer cannot give", () => {
    const p = check([row({ ...base, Role: "Super Admin" })], ctx({ assignableRoles: ["employee", "team_lead", "manager"] }));
    expect(messages(p)).toEqual(["role: You cannot give the Super Admin role. Ask a Super Admin."]);
    expect(messages(check([row({ ...base, Role: "Boss" })]))[0]).toMatch(/is not a role/);
  });

  it("checks employee IDs for format and duplicates", () => {
    const p = check([row({ ...base, "Employee ID": "EMP-002" }), row({ ...base, "Work email": "b@example.com", "Employee ID": "E12" })]);
    expect(messages(p, 2)).toEqual(["employeeCode: EMP-002 is already used in the portal."]);
    expect(messages(p, 3)).toEqual(["employeeCode: Use the format EMP-012, or leave it blank."]);
  });

  it("creates missing teams only when allowed", () => {
    const p = check([row({ ...base, Teams: "Delivery; Design" }), row({ ...base, "Work email": "b@example.com", Teams: "design" })]);
    expect(p.ready).toBe(true);
    expect(p.teamsToCreate).toEqual(["Design"]);
    expect(p.rows[0]!.person!.teams).toEqual(["Delivery", "Design"]);
    expect(p.rows[1]!.person!.teams).toEqual(["Design"]);
    const strict = check([row({ ...base, Teams: "Design" })], ctx({ createMissingTeams: false }));
    expect(messages(strict)[0]).toMatch(/There is no team called "Design"/);
  });

  it("parses dates without guessing day and month", () => {
    expect(parseStartDate("2026-01-15")).toBe("2026-01-15");
    expect(parseStartDate("2026/1/5")).toBe("2026-01-05");
    expect(parseStartDate("15 Jan 2026")).toBe("2026-01-15");
    expect(parseStartDate("Jan 15, 2026")).toBe("2026-01-15");
    expect(parseStartDate("03/04/2026")).toBeNull();
    expect(parseStartDate("2026-02-30")).toBeNull();
    expect(messages(check([row({ ...base, "Start date": "03/04/2026" })]))[0]).toMatch(/Use YYYY-MM-DD/);
  });

  it("parses US dollar salaries and keeps them for Super Admins only", () => {
    expect(parseUsd("1000")).toBe("1000.00");
    expect(parseUsd("USD 1,250.5")).toBe("1250.50");
    expect(parseUsd("$1,000")).toBe("1000.00");
    expect(parseUsd("0")).toBeNull();
    expect(parseUsd("1k")).toBeNull();
    expect(check([row({ ...base, "Monthly salary": "1,000" })]).rows[0]!.person!.salaryUsd).toBe("1000.00");
    const admin = check([row({ ...base, "Monthly salary": "1000" })], ctx({ canSetSalary: false }));
    expect(admin.ready).toBe(true);
    expect(admin.rows[0]!.person!.salaryUsd).toBeNull();
    expect(admin.rows[0]!.warnings[0]!.message).toMatch(/only a Super Admin adds salaries/);
  });

  it("knows time zone names and short forms", () => {
    expect(parseTimeZone("PKT", "UTC")).toBe("Asia/Karachi");
    expect(parseTimeZone("Asia/Karachi", "UTC")).toBe("Asia/Karachi");
    expect(parseTimeZone("", "Asia/Karachi")).toBe("Asia/Karachi");
    expect(parseTimeZone("Mars/Base", "UTC")).toBeNull();
    expect(parseTimeZone("Pakistan Standard", "UTC")).toBeNull();
  });

  it("a clean file is ready and says how many people", () => {
    const p = check([row(base), row({ ...base, "Work email": "ivy@example.com", "Legal first name": "Ivy", "Legal last name": "Hassan" })]);
    expect(p).toMatchObject({ ready: true, valid: 2, invalid: 0, fileErrors: [] });
  });
});
