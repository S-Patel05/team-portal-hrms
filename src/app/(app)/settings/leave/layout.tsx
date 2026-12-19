import type { ReactNode } from "react";
import { forbidden } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { SettingsLeaveTabs } from "@/modules/leave/components/settings-tabs";

/** Settings › Leave (owned by LEAVE): policies, holiday calendars, balances. */
export default async function SettingsLeaveLayout({ children }: { children: ReactNode }) {
  const actor = await requirePageActor();
  const manage = can(actor, "leave.manage");
  const holidays = can(actor, "holidays.manage");
  if (!manage && !holidays) forbidden();
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Settings", href: "/settings" }, { label: "Leave" }]}
        title="Leave policies"
        standfirst="Leave types and their rules, the holiday calendars, and everyone’s balances. Company policy, not legal advice."
      />
      <SettingsLeaveTabs
        tabs={[
          ...(manage ? [{ href: "/settings/leave", label: "Types and policies" }] : []),
          ...(holidays ? [{ href: "/settings/leave/holidays", label: "Holidays" }] : []),
          ...(manage ? [{ href: "/settings/leave/balances", label: "Balances" }] : []),
        ]}
      />
      {children}
    </>
  );
}
