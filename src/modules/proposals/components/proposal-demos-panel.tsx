"use client";

import { useEffect } from "react";
import Link from "next/link";
import { MonitorPlay } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge, type StatusTone } from "@/components/shell/status-badge";
import { demoStatusAction, requestProposalDemosAction } from "@/modules/demos/actions";
import type { ProposalOptionDemo } from "@/modules/demos/service";
import { useAction } from "./use-action";

const PENDING = new Set(["queued", "generating", "validating"]);

function demoState(d: ProposalOptionDemo["demo"]): { label: string; tone: StatusTone } {
  if (!d) return { label: "No demo yet", tone: "muted" };
  if (PENDING.has(d.status)) return { label: "Generating", tone: "info" };
  if (d.status === "failed") return { label: "Failed", tone: "danger" };
  if (d.stale) return { label: "Out of date", tone: "warning" };
  return { label: `Ready · v${d.demoVersion}`, tone: "success" };
}

/**
 * One interactive demo per option (DEMO-01 via PROP-01). Generation runs in the worker; the
 * panel polls the pending demos and refreshes when they finish. A demo goes out of date when
 * the option's scope or name, or the proposal's baseline, changes.
 */
export function ProposalDemosPanel({ projectId, proposalId, options, canGenerate }: { projectId: string; proposalId: string; options: ProposalOptionDemo[]; canGenerate: boolean }) {
  const { run, pending, router } = useAction();
  const pendingIds = options.flatMap((o) => (o.demo && PENDING.has(o.demo.status) ? [o.demo.id] : []));
  const key = pendingIds.join(",");

  useEffect(() => {
    if (!key) return;
    const ids = key.split(",");
    const timer = window.setInterval(async () => {
      const r = await demoStatusAction({ demoIds: ids }).catch(() => null);
      if (r?.ok && r.data.some((d) => !PENDING.has(d.status))) router.refresh();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [key, router]);


  return (
    <div className="space-y-3">
      <ul className="space-y-2.5 text-cell">
        {options.map((o) => {
          const s = demoState(o.demo);
          return (
            <li key={o.tierId} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 font-medium">{o.tierName}</span>
              <span className="flex items-center gap-2">
                <StatusBadge tone={s.tone}>{s.label}</StatusBadge>
                {o.demo && o.demo.status === "ready" && (
                  <Link href={`/projects/${projectId}/exports/demos/${o.demo.id}`} className="rounded-xs text-ink underline-offset-[0.2em] fine:hover:underline">
                    View<span className="sr-only"> the {o.tierName} demo</span>
                  </Link>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {canGenerate && (
        <Button
          size="sm"
          variant="outline"
          disabled={pending || pendingIds.length > 0}
          onClick={() =>
            run(requestProposalDemosAction, { projectId, proposalId }, {
              success: (d) => `${d.ids.length} demo${d.ids.length === 1 ? "" : "s"} queued${d.skipped.length ? `; skipped ${d.skipped.join(", ")} (no modules in scope)` : ""}`,
            })
          }
        >
          <MonitorPlay data-icon="inline-start" /> {options.some((o) => o.demo) ? "Regenerate demos" : "Generate demos"}
        </Button>
      )}
    </div>
  );
}
