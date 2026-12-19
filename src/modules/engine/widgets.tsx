import Link from "next/link";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { CircleMinus } from "lucide-react";
import { StatusBadge } from "@/components/shell/status-badge";
import { WidgetFrame } from "@/components/shell/widget-frame";
import { FigureCell, FigureStrip, Meter } from "@/modules/dashboards/components/bits";
import type { DashboardWidget } from "@/platform/dashboard";
import { can } from "@/platform/authz/policy";
import { PROJECT_STATUSES, PROJECT_STATUS_LABELS } from "@/modules/clients/labels";
import { getBudgetSettings, monthSpentMicros } from "@/modules/ai/settings";
import { formatMicros, monthKey } from "@/modules/ai/types";
import { RUN_KIND_LABELS, RUN_STATUS_LABELS, RUN_STATUS_TONES } from "./labels";
import { pipelineSummary } from "./service";

/** First-person live-state line for a run (DIRECTION.md §13.2): what the engine is doing, with its progress. */
function runLine(r: { status: string; progress: number | null; currentStep: string | null; title: string }) {
  const step = r.currentStep ? RUN_KIND_LABELS[r.currentStep] ?? r.currentStep.replace(/[_-]/g, " ") : null;
  if (r.status === "queued") return "Queued · starts when a worker is free";
  if (r.status === "waiting_input") return "Waiting for your input";
  const pct = r.progress !== null && r.progress !== undefined ? `${Math.round(r.progress)}%` : null;
  return [step ? `${step}…` : "Working…", pct].filter(Boolean).join(" · ");
}

/** Engine pipeline view for managers (PLAT-08 engine view, ENG-08). Owner: ENGINE. */
export const widgets: DashboardWidget[] = [
  {
    id: "engine.pipeline",
    title: "Client projects",
    order: 400,
    size: "lg",
    permission: "projects.manage",
    async render({ actor }) {
      const s = await pipelineSummary(actor);
      const counts = new Map(s.byStage.map((r) => [r.status, r.n]));
      const open = PROJECT_STATUSES.filter((st) => st !== "closed");
      const total = open.reduce((n, st) => n + (counts.get(st) ?? 0), 0);
      const showSpend = can(actor, "ai.manage");
      const [spent, budget] = showSpend ? await Promise.all([monthSpentMicros(monthKey()), getBudgetSettings()]) : [0, null];
      return (
        <WidgetFrame title="Client projects" description={`${total} open client project${total === 1 ? "" : "s"} · ${s.sourcesThisWeek} source${s.sourcesThisWeek === 1 ? "" : "s"} added this week`} more={{ href: "/clients", label: "All projects" }}>
          {/* Projects by stage as one figure strip (Understand → Scope → Build), never six boxes. */}
          <FigureStrip aria-label="Open projects by stage" className="grid-cols-3 sm:grid-flow-col sm:auto-cols-fr">
            {open.map((st) => (
              <FigureCell key={st} label={PROJECT_STATUS_LABELS[st]} value={counts.get(st) ?? 0} current={(counts.get(st) ?? 0) > 0} className="max-sm:[&:nth-child(3n+1)]:pl-0 max-sm:[&:nth-child(n+4)]:border-t max-sm:[&:nth-child(n+4)]:border-line" />
            ))}
          </FigureStrip>

          <div className="mt-5 flex items-baseline justify-between gap-3">
            <h3 className="text-ui text-ink">Running now</h3>
            <span className="tabular text-cell text-ink-muted">{s.active.length || "nothing"}</span>
          </div>
          {s.active.length === 0 ? (
            <p className="mt-1.5 flex items-center gap-2 text-body text-ink-muted">
              <CircleMinus className="size-4 shrink-0 text-ink-subtle" aria-hidden />
              Nothing running. Source reading, briefs and system probes show their progress here.
            </p>
          ) : (
            <Ledger className="mt-1">
              {s.active.map((r) => (
                <Link key={r.id} href={`/projects/${r.projectId}/runs/${r.id}`} className="ledger-row ledger-row--link ledger-row--two gap-x-4">
                  <span className="min-w-0">
                    <span className="block truncate text-body text-ink">{r.title}</span>
                    <span className="mt-0.5 flex items-center gap-2 text-cell text-ink-muted">
                      <StatusBadge tone={r.status === "running" ? "info" : r.status === "waiting_input" ? "warning" : "neutral"} size="sm" className="shrink-0">
                        {r.status === "running" ? "Running" : r.status === "waiting_input" ? "Needs input" : "Queued"}
                      </StatusBadge>
                      <span className="truncate">
                        {runLine(r)} · {r.projectName}
                      </span>
                    </span>
                  </span>
                  <span className="w-24">
                    <Meter value={r.progress ?? 0} max={100} />
                  </span>
                </Link>
              ))}
            </Ledger>
          )}

          {s.failures.length > 0 && (
            <>
              <div className="mt-5 flex items-baseline justify-between gap-3">
                <h3 className="text-ui text-ink">Needs a look</h3>
                <span className="tabular text-cell text-ink-muted">{s.failures.length}</span>
              </div>
              <Ledger className="mt-1">
                {s.failures.map((f) => (
                  <LedgerRow
                    key={f.id}
                    label={
                      <Link href={`/projects/${f.projectId}/runs/${f.id}`} className="block truncate rounded-xs text-body text-ink fine:hover:underline">
                        {f.title}
                      </Link>
                    }
                    meta={f.clientName ?? f.projectName}
                    lines={2}
                    state={<StatusBadge tone={RUN_STATUS_TONES[f.status]}>{RUN_STATUS_LABELS[f.status]}</StatusBadge>}
                  />
                ))}
              </Ledger>
            </>
          )}

          {showSpend && budget && (
            <div className="mt-5 border-t border-line pt-4">
              <div className="flex items-baseline justify-between gap-3 text-cell">
                <span className="text-ink">AI spend this month</span>
                <Link href="/admin/ai" className="tabular rounded-xs text-ink-muted fine:hover:text-ink fine:hover:underline">
                  {formatMicros(spent)}
                  {budget.monthlyBudgetMicros > 0 && ` of ${formatMicros(budget.monthlyBudgetMicros)}`}
                </Link>
              </div>
              {budget.monthlyBudgetMicros > 0 && <Meter value={spent} max={budget.monthlyBudgetMicros} className="mt-2" />}
            </div>
          )}
        </WidgetFrame>
      );
    },
  },
];
