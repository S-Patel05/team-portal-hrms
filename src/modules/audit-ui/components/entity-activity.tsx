import Link from "next/link";
import { ArrowRight, History, Lock } from "lucide-react";
import { DateTimeText } from "@/components/shell/date-time-text";
import { EmptyState } from "@/components/shell/empty-state";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { FIELD_LABELS } from "@/modules/org/fields";
import type { Actor } from "@/platform/authz/actor";
import { queryAuditLog } from "../service";
import { describeAction } from "../labels";

/** Recent audit entries about one record, as plain sentences with faces (server component; requires audit.read). */
export async function EntityActivity({ actor, entityType, entityId, limit = 25 }: { actor: Actor; entityType: string; entityId: string; limit?: number }) {
  const { rows, nextCursor } = await queryAuditLog(actor, { entityType, entityId }, { limit });
  if (rows.length === 0) return <EmptyState compact icon={History} hue="slate" title="Nothing recorded yet." description="Changes to this record, and every look at its private details, appear here as they happen." />;
  return (
    <div className="kw-card p-2 md:p-3">
      <ol className="flex flex-col">
        {rows.map((r, i) => {
          const fields = Array.isArray(r.meta.fields) ? (r.meta.fields as string[]).map((f) => FIELD_LABELS[f] ?? f.replace(/([A-Z])/g, " $1").toLowerCase()) : [];
          return (
            <li key={r.id} className={`flex gap-3 px-2 py-3 ${i > 0 ? "border-t border-line" : ""}`}>
              <UserAvatar name={r.actorName ?? "System"} size="sm" className="mt-0.5" />
              <div className="min-w-0 flex-1">
                <p className="text-body text-ink">
                  <span className="font-semibold">{r.actorName ?? "System"}</span> {describeAction(r.action)}
                  {fields.length > 0 && <span className="text-ink-2"> ({fields.join(", ")})</span>}
                </p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-2">
                  <DateTimeText value={r.occurredAt} timeZone={actor.timezone} showZone />
                  {r.impersonatorName && <span>· while {r.impersonatorName} was viewing as them</span>}
                  {r.onBehalfOfName && <span>· for {r.onBehalfOfName}</span>}
                  {r.sensitivity === "sensitive" && (
                    <span className="inline-flex items-center gap-1">
                      · <Lock aria-hidden className="size-3.5" /> Private information
                    </span>
                  )}
                  {r.outcome !== "success" && (
                    <StatusBadge tone="bad" size="sm">
                      {r.outcome === "denied" ? "Stopped" : "Failed"}
                    </StatusBadge>
                  )}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      {nextCursor && (
        <p className="px-2 pt-2 pb-1">
          <Link
            href={`/admin/audit?entityType=${encodeURIComponent(entityType)}&entityId=${encodeURIComponent(entityId)}`}
            className="inline-flex min-h-11 items-center gap-1.5 text-ui font-semibold text-action-ink underline-offset-[0.2em] fine:min-h-8 fine:hover:underline"
          >
            See the full history in the audit log <ArrowRight aria-hidden className="size-4" />
          </Link>
        </p>
      )}
    </div>
  );
}
