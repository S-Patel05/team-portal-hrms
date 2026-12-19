import { PageHeader } from "@/components/shell/page-header";
import { requirePagePermission, can } from "@/platform/authz";
import { emailSettings } from "@/platform/env";
import { loadCompanySettings } from "@/modules/settings/service";
import { RosterImport } from "@/modules/settings/launch/components/roster-import";

export const metadata = { title: "Import a roster" };

/** Launch step 7: add everyone from a CSV or Excel roster, checked row by row before anything is created. */
export default async function RosterImportPage() {
  const actor = await requirePagePermission("people.manage");
  const settings = await loadCompanySettings();
  const back = can(actor, "settings.manage") ? { label: "Launch", href: "/setup" } : { label: "People", href: "/people" };
  return (
    <>
      <PageHeader
        breadcrumbs={[back, { label: "Import a roster" }]}
        title="Import your roster"
        standfirst="Add everyone at once from a spreadsheet. The portal checks every row first. Nothing is created until you press Create."
      />
      <div className="max-w-(--content-max)">
        <RosterImport
          domain={settings.workspaceDomain}
          canTeams={can(actor, "teams.manage")}
          canSalary={can(actor, "compensation.manage")}
          emailOn={emailSettings().driver !== "log"}
        />
      </div>
    </>
  );
}
