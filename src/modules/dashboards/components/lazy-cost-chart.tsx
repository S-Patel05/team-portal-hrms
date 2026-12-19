"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * The finance widget's chart, split out of the dashboard's first-load JS. A static import from the
 * (server) widget registry put Recharts (~108 KB gzip) on /dashboard for every user, including
 * people who never see the finance widget. Now the chunk loads only where the widget renders.
 */
export const LazyMonthlyCostChart = dynamic(() => import("@/modules/finance/components/finance-charts").then((m) => m.MonthlyCostChart), {
  loading: () => (
    <div className="space-y-3" aria-busy="true" aria-label="Loading chart">
      <Skeleton className="h-7 w-full" />
      <Skeleton className="h-72 w-full" />
    </div>
  ),
});
