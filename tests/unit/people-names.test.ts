/** Legal vs work names (BUILD-CONTRACT §9) and the pure Owner rules (§10). */
import { describe, expect, it } from "vitest";
import { deriveDisplayName, hasPseudonym, legalFullName, legalWithWorkName, workFirstName, workName } from "@/modules/org/names";
import { canSeeLegalName, legalAndWorkName, legalName, legalNameOrNull, payrollName } from "@/modules/org/legal-name";
import { ownerRuleViolation } from "@/platform/authz/owner";
import { fakeActor } from "../helpers/actor";

const mehta = { id: "emp-mehta", firstName: "Rohan", lastName: "Mehta", workName: "Ravi M", displayName: "Ravi M" };
const morgan = { id: "emp-morgan", firstName: "Morgan", lastName: "Hale", workName: null, displayName: "Morgan Hale" };

describe("name helpers", () => {
  it("derives the display name from the work name, else the legal name", () => {
    expect(deriveDisplayName(mehta)).toBe("Ravi M");
    expect(deriveDisplayName(morgan)).toBe("Morgan Hale");
    expect(deriveDisplayName({ ...mehta, workName: "   " })).toBe("Rohan Mehta");
    expect(deriveDisplayName({ firstName: " Nora ", lastName: " Castillo", workName: null })).toBe("Nora Castillo");
  });

  it("work name, legal name and the internal 'Legal (Work)' label", () => {
    expect(workName(mehta)).toBe("Ravi M");
    expect(workName(morgan)).toBe("Morgan Hale");
    expect(workFirstName(mehta)).toBe("Ravi");
    expect(legalFullName(mehta)).toBe("Rohan Mehta");
    expect(hasPseudonym(mehta)).toBe(true);
    expect(hasPseudonym({ ...morgan, workName: "morgan hale" })).toBe(false);
    expect(legalWithWorkName(mehta)).toBe("Rohan Mehta (Ravi M)");
    expect(legalWithWorkName(morgan)).toBe("Morgan Hale");
  });
});

describe("legal-name visibility per role", () => {
  const self = fakeActor("employee", { id: mehta.id });
  const colleague = fakeActor("employee", { id: "emp-ivy" });
  const lead = fakeActor("team_lead", { id: "emp-lead", team: [mehta.id] });
  const manager = fakeActor("manager"); // no payroll or compensation since FINX-01
  const admin = fakeActor("admin"); // people.manage
  const superAdmin = fakeActor("super_admin");

  it("the person themself sees it", () => {
    expect(canSeeLegalName(self, mehta.id)).toBe(true);
    expect(legalName(mehta, self)).toBe("Rohan Mehta");
  });

  it("colleagues, team leads and (since FINX-01, payroll is Super Admin only) managers do not", () => {
    for (const a of [colleague, lead, manager]) {
      expect(canSeeLegalName(a, mehta.id)).toBe(false);
      expect(canSeeLegalName(a)).toBe(false);
      expect(() => legalName(mehta, a)).toThrow(/legal name/);
      expect(legalNameOrNull(mehta, a)).toBeNull();
      expect(payrollName(mehta, a)).toBe("Ravi M");
      expect(legalAndWorkName(mehta, a)).toBe("Ravi M");
    }
  });

  it("people.manage and Super Admins do", () => {
    for (const a of [admin, superAdmin]) {
      expect(canSeeLegalName(a, mehta.id)).toBe(true);
      expect(legalName(mehta, a)).toBe("Rohan Mehta");
      expect(payrollName(mehta, a)).toBe("Rohan Mehta");
      expect(legalAndWorkName(mehta, a)).toBe("Rohan Mehta (Ravi M)");
    }
  });

  it("a people.manage grant is enough; a payroll grant below Super Admin is ignored (FINX-01); a revoked default is not", () => {
    const granted = fakeActor("employee", { overrides: [{ permission: "people.manage", effect: "grant", scope: "org" }] });
    expect(canSeeLegalName(granted, mehta.id)).toBe(true);
    const payrollGrant = fakeActor("employee", { overrides: [{ permission: "payroll.disburse", effect: "grant", scope: "org" }] });
    expect(canSeeLegalName(payrollGrant, mehta.id)).toBe(false);
    const stripped = fakeActor("admin", {
      overrides: (["people.manage"] as const).map((permission) => ({ permission, effect: "revoke" as const, scope: "org" as const })),
    });
    expect(canSeeLegalName(stripped, mehta.id)).toBe(false);
  });
});

describe("Owner rules (pure)", () => {
  const OWNER = "emp-morgan";
  const morganA = fakeActor("super_admin", { id: OWNER });
  const raviA = fakeActor("super_admin", { id: "emp-ravi" });
  const noraA = fakeActor("admin", { id: "emp-nora" });
  const owner = { id: OWNER, role: "super_admin" };
  const ravi = { id: "emp-ravi", role: "super_admin" };
  const otherSa = { id: "emp-sa2", role: "super_admin" };
  const employee = { id: "emp-1", role: "employee" };

  it("nobody demotes, deactivates or changes the Owner's access — not even the Owner", () => {
    for (const change of ["demote", "deactivate", "access"] as const) {
      expect(ownerRuleViolation(raviA, owner, change, OWNER)).toMatch(/Owner/);
      expect(ownerRuleViolation(morganA, owner, change, OWNER)).toMatch(/Owner/);
    }
  });

  it("only the Owner edits the Owner's record", () => {
    expect(ownerRuleViolation(morganA, owner, "edit", OWNER)).toBeNull();
    expect(ownerRuleViolation(raviA, owner, "edit", OWNER)).toMatch(/Only the Owner/);
  });

  it("only the Owner demotes, deactivates or changes the access of another Super Admin", () => {
    for (const change of ["demote", "deactivate", "access"] as const) {
      expect(ownerRuleViolation(morganA, ravi, change, OWNER)).toBeNull();
      expect(ownerRuleViolation(raviA, otherSa, change, OWNER)).toMatch(/Only the Owner/);
      expect(ownerRuleViolation(raviA, ravi, change, OWNER)).toMatch(/Only the Owner/);
    }
    expect(ownerRuleViolation(raviA, otherSa, "edit", OWNER)).toBeNull();
    expect(ownerRuleViolation(noraA, otherSa, "edit", OWNER)).toMatch(/Super Admin/);
  });

  it("does not restrict changes to people below Super Admin", () => {
    for (const change of ["demote", "deactivate", "access", "edit"] as const) {
      expect(ownerRuleViolation(raviA, employee, change, OWNER)).toBeNull();
      expect(ownerRuleViolation(noraA, employee, change, OWNER)).toBeNull();
    }
  });

  it("without a recorded Owner, Super Admins are peers (legacy)", () => {
    expect(ownerRuleViolation(raviA, otherSa, "demote", null)).toBeNull();
    expect(ownerRuleViolation(noraA, otherSa, "demote", null)).toMatch(/Super Admin/);
  });
});
