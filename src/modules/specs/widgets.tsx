import Link from "next/link";
import { fmtListDay } from "@/platform/time/display";
import type { DashboardWidget } from "@/platform/dashboard";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StateGlyph } from "@/components/shell/glyphs";
import { StatusBadge } from "@/components/shell/status-badge";
import { WidgetFrame } from "@/components/shell/widget-frame";
import { DateTimeText } from "@/components/shell/date-time-text";

const due = (iso: string, tz: string) => fmtListDay(iso, tz);

/** Module "specs" dashboard widgets (async server components). Owner: SPECS; chrome aligned with the dashboard by DASHBOARDS. */
export const widgets: DashboardWidget[] = [
  {
    id: "specs.reviews",
    title: "Spec reviews",
    order: 320,
    size: "sm",
    permission: "specs.review",
    async render({ actor }) {
      const { listMyReviews } = await import("./service");
      const { mine } = await listMyReviews(actor);
      // People who have never been asked to review do not need a permanent "nothing to review" slab.
      if (mine.length === 0) return null;
      const open = mine.filter((r) => r.status === "assigned" || r.status === "in_progress");
      const overdue = open.filter((r) => r.overdue).length;
      return (
        <WidgetFrame title="Spec reviews" description={open.length ? `${open.length} assigned to you${overdue ? ` · ${overdue} overdue` : ""}` : "all caught up"} more={{ href: "/reviews", label: "Reviews" }}>
          {open.length === 0 ? (
            <EmptyState compact piece="lower" title="Nothing to review right now." description="New assignments land here and in your notifications." />
          ) : (
            <Ledger>
              {open.slice(0, 3).map((r) => (
                <LedgerRow
                  key={r.id}
                  lines={2}
                  label={
                    <Link href={`/reviews/${r.id}`} className="block truncate rounded-xs text-body text-ink fine:hover:underline">
                      {r.documentTitle}
                    </Link>
                  }
                  meta={`${r.versionLabel} · ${r.projectName} · due ${due(r.dueAt, actor.timezone)}`}
                  state={
                    r.overdue ? (
                      <span className="inline-flex items-center gap-1.5 text-cell text-bad">
                        <StateGlyph shape="slash" color="bad" size={8} />
                        Overdue
                      </span>
                    ) : r.status === "in_progress" ? (
                      <span className="inline-flex items-center gap-1.5 text-cell text-ink">
                        <StateGlyph shape="half" color="warn" size={8} />
                        In progress
                      </span>
                    ) : undefined
                  }
                />
              ))}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },
  {
    id: "specs.recent",
    title: "Specifications",
    order: 330,
    size: "md",
    permission: "specs.read",
    async render({ actor }) {
      const { recentDocuments } = await import("./service");
      const docs = await recentDocuments(actor, 4);
      return (
        <WidgetFrame title="Specifications" description="recently updated" more={{ href: "/specs", label: "All specs" }}>
          {docs.length === 0 ? (
            <EmptyState compact piece="lower" title="No specs yet." description="Specs for client projects you can see appear here as soon as one is drafted." />
          ) : (
            <Ledger>
              {docs.map((d) => (
                <LedgerRow
                  key={d.id}
                  lines={2}
                  label={
                    <Link href={`/projects/${d.projectId}/specs/${d.id}`} className="block truncate rounded-xs text-body text-ink fine:hover:underline">
                      {d.title}
                    </Link>
                  }
                  meta={
                    <>
                      {d.clientName ?? d.projectName} · <DateTimeText value={d.updatedAt} timeZone={actor.timezone} format="relative" />
                    </>
                  }
                  state={d.activeCr ? <StatusBadge tone="info">{d.activeCr.key}</StatusBadge> : d.currentBaseline ? <StatusBadge tone="success">{d.currentBaseline.label}</StatusBadge> : <StatusBadge tone="neutral">Draft</StatusBadge>}
                />
              ))}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },
];
