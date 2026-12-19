import { PageHeader } from "@/components/shell/page-header";
import { requirePagePermission } from "@/platform/authz";
import { auditFilterOptions, auditSummary } from "@/modules/audit-ui/service";
import { AuditView } from "@/modules/audit-ui/components/audit-view";

export const metadata = { title: "Audit log" };

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requirePagePermission("audit.read");
  const sp = await searchParams;
  const [options, summary] = await Promise.all([auditFilterOptions(actor), auditSummary(actor)]);
  const uuid = /^[0-9a-f-]{36}$/i;
  const n = (v: number) => new Intl.NumberFormat("en-US").format(v);
  return (
    <>
      <PageHeader
        title="Audit log"
        standfirst={`Who did what, and when. ${n(summary.last24h)} ${summary.last24h === 1 ? "thing" : "things"} happened in the last 24 hours. In the last 7 days, ${n(summary.sensitive7d)} touched private information and ${n(summary.denied7d)} ${summary.denied7d === 1 ? "was" : "were"} stopped for lack of permission.`}
      />
      <AuditView
        options={options}
        timeZone={actor.timezone}
        initial={{
          entityType: sp.entityType && /^[\w.-]{1,60}$/.test(sp.entityType) ? sp.entityType : "",
          entityId: sp.entityId && sp.entityId.length <= 80 ? sp.entityId : "",
          actorId: sp.actor && uuid.test(sp.actor) ? sp.actor : "",
          action: sp.action && sp.action.length <= 80 ? sp.action : "",
          outcome: sp.outcome === "denied" ? "denied" : "",
        }}
      />
    </>
  );
}
