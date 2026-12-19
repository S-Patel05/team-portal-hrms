import { AttentionLedgerSkeleton } from "@/modules/dashboards/components/attention";
import { HeroSkeleton } from "@/modules/dashboards/components/hero";
import { WidgetLoading } from "./widget-boundary";

/** Mirrors Home: greeting, the hero (a sentence and a button), attention, then the 7:5 grid. Never shifts layout. */
export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite" aria-label="Loading your day" className="mx-auto flex max-w-(--content-max) flex-col gap-5 lg:gap-7">
      <div className="flex flex-col gap-2 pt-1">
        <span className="kw-bar h-8 w-72 max-w-full" />
        <span className="kw-bar h-4 w-48 max-w-full" />
      </div>
      <HeroSkeleton />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start lg:gap-6">
        <div className="flex flex-col gap-5 lg:col-span-7 lg:gap-6">
          <AttentionLedgerSkeleton />
          <WidgetLoading title="Your work" size="lg" />
        </div>
        <div className="flex flex-col gap-5 lg:col-span-5 lg:gap-6">
          <WidgetLoading title="End-of-day report" size="sm" />
          <WidgetLoading title="Leave" size="sm" />
        </div>
      </div>
    </div>
  );
}
