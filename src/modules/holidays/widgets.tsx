import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { CalendarDays } from "lucide-react";
import { StatusBadge } from "@/components/shell/status-badge";
import { WidgetFrame } from "@/components/shell/widget-frame";
import type { DashboardWidget } from "@/platform/dashboard";
import { isoListDay } from "@/modules/dashboards/format";
import { upcomingHolidaysFor } from "./service";

/** Module "holidays" dashboard widgets (async server components). Owner: LEAVE. */
export const widgets: DashboardWidget[] = [
  {
    id: "holidays.upcoming",
    title: "Upcoming holidays",
    order: 160,
    size: "sm",
    permission: "leave.self",
    async render({ actor }) {
      const { calendar, items } = await upcomingHolidaysFor(actor, 4);
      return (
        <WidgetFrame title="Upcoming holidays" description={calendar ? `${calendar.name} calendar` : undefined} more={{ href: "/leave/calendar", label: "Calendar" }}>
          {items.length === 0 ? (
            <EmptyState compact piece="stem" title="No more holidays on your calendar this year." description="Public holidays on your calendar appear here as they’re added." />
          ) : (
            <Ledger>
              {items.map((h) => (
                <LedgerRow
                  key={h.id}
                  label={
                    <span className="inline-flex min-w-0 items-center gap-2 text-ink">
                      <CalendarDays aria-hidden className="size-4 shrink-0 text-info-ink" />
                      <span className="truncate">{h.name}</span>
                    </span>
                  }
                  state={
                    h.provisional ? (
                      <StatusBadge tone="warning" size="sm">
                        Provisional
                      </StatusBadge>
                    ) : undefined
                  }
                  value={<span className="tabular text-cell text-ink-muted">{isoListDay(h.date)}</span>}
                />
              ))}
            </Ledger>
          )}
        </WidgetFrame>
      );
    },
  },
];
