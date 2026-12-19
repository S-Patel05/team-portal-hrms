import { PageHeader } from "@/components/shell/page-header";
import { requirePagePermission, can } from "@/platform/authz";
import { ROLES, ROLE_RANK, type Role } from "@/platform/authz/permissions";
import { todayIn } from "@/platform/time";
import { listEmployeeOptions, listTeams, listTemplates } from "@/modules/org/service";
import { loadCompanySettings } from "@/modules/settings/service";
import { defaultZoneOf, normalizeTimeZones } from "@/platform/region/zones";
import { EmployeeForm } from "@/modules/org/components/employee-form";
import { emptyEmployee } from "@/modules/org/employee-defaults";

export const metadata = { title: "Add person" };

export default async function NewEmployeePage() {
  const actor = await requirePagePermission("people.manage");
  const [people, teams, templates, settings] = await Promise.all([listEmployeeOptions(actor), listTeams(actor), listTemplates(actor, "onboarding"), loadCompanySettings()]);
  const assignable: Role[] = can(actor, "roles.manage")
    ? ROLES.filter((r) => actor.role === "super_admin" || ROLE_RANK[r] < ROLE_RANK[actor.role]).slice().reverse()
    : ["employee"];
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "People", href: "/people" }, { label: "Add person" }]}
        title="Add a person"
        standfirst="A new record. The legal name goes on slips and contracts; the work name goes everywhere else. Payout details and documents come next, on their record."
      />
      <div className="kw-settle" style={{ "--i": 1 } as React.CSSProperties}>
        <EmployeeForm
          mode="create"
          initial={emptyEmployee({ timezone: defaultZoneOf(normalizeTimeZones(settings.timeZones)), today: todayIn(actor.timezone) })}
          managers={people.map((p) => ({ id: p.id, name: p.name, designation: p.designation }))}
          teams={teams.map((t) => ({ id: t.id, name: t.name }))}
          templates={templates.map((t) => ({ id: t.id, name: t.name }))}
          assignableRoles={assignable}
          domain={settings.workspaceDomain}
          defaultSchedule={{ startTime: settings.defaultWorkStart, endTime: settings.defaultWorkEnd, workDays: settings.workWeek }}
        />
      </div>
    </>
  );
}
