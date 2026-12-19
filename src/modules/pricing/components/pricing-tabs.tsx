"use client";

import { useState } from "react";
import { MoneyText } from "@/components/shell/money-text";
import { cn } from "@/lib/utils";
import type { TierPricing } from "../lib/dto";
import { TierPriceSheet } from "./pricing-sheet";

/** One price sheet per tier. Inactive sheets stay mounted (hidden) so unsaved edits survive switching. */
export function PricingTabs({ proposalId, tiers, canEdit }: { proposalId: string; tiers: TierPricing[]; canEdit: boolean }) {
  const [active, setActive] = useState(tiers[0]?.tierId ?? "");
  return (
    <div className="slab">
      <div role="tablist" aria-label="Versions" className="flex overflow-x-auto border-b border-line">
        {tiers.map((t) => {
          const selected = t.tierId === active;
          return (
            <button
              key={t.tierId}
              role="tab"
              type="button"
              id={`tab-${t.tierId}`}
              aria-selected={selected}
              aria-controls={`panel-${t.tierId}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(t.tierId)}
              onKeyDown={(e) => {
                const i = tiers.findIndex((x) => x.tierId === t.tierId);
                const next = e.key === "ArrowRight" ? tiers[(i + 1) % tiers.length] : e.key === "ArrowLeft" ? tiers[(i - 1 + tiers.length) % tiers.length] : null;
                if (next) {
                  setActive(next.tierId);
                  document.getElementById(`tab-${next.tierId}`)?.focus();
                }
              }}
              className={cn(
                "-mb-px flex min-w-40 flex-1 flex-col items-start gap-0.5 border-b-2 px-5 py-3 text-left transition-colors duration-(--dur-ui) ease-out focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                selected ? "border-action bg-surface" : "border-transparent fine:hover:bg-raised",
              )}
            >
              <span className={cn("text-ui font-semibold", selected ? "text-ink" : "text-ink-2")}>{t.tierName}</span>
              {t.priced ? (
                <MoneyText amount={t.totalMinor} currency={t.currency} className="text-[1.25rem] leading-tight font-semibold text-ink" />
              ) : (
                <span className="text-ui font-semibold text-wait-ink">No price yet</span>
              )}
            </button>
          );
        })}
      </div>
      {tiers.map((t) => (
        <div key={t.tierId} role="tabpanel" id={`panel-${t.tierId}`} aria-labelledby={`tab-${t.tierId}`} hidden={t.tierId !== active} className="p-5">
          <TierPriceSheet proposalId={proposalId} tier={t} canEdit={canEdit} />
        </div>
      ))}
    </div>
  );
}
