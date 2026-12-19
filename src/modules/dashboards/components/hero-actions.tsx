"use client";

import { useState } from "react";
import { Building2, Coffee, House, LogIn, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { SegmentedControl } from "@/components/shell/segmented-control";
import { useClock } from "@/modules/attendance/components/clock-control";
import { TRUST_LINE } from "@/modules/attendance/components/clock-pill";
import type { ClockStateDTO, WorkModeValue } from "@/modules/attendance/dto";

/**
 * The Home hero's one action for the clock states (DIRECTION-V3 §8 moment 1, SURFACE-GUIDE §3.1):
 * Office/Remote (last choice preselected) and Clock in · Take a break (tonal) · End break. It uses the
 * attendance module's own actions (unchanged), then refreshes the page so the hero, the clock pill and
 * the phone bar all say the same thing.
 */
export function HeroClockActions({ initial, kind }: { initial: ClockStateDTO; kind: "clock-in" | "working" | "break" }) {
  const c = useClock(initial, "dashboard");
  const [mode, setMode] = useState<WorkModeValue>(initial.defaultMode);

  if (kind === "clock-in") {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <SegmentedControl
            label="Where are you working today?"
            value={mode}
            onChange={setMode}
            size="lg"
            className="w-full sm:w-auto"
            options={[
              { value: "office", label: "Office", icon: Building2 },
              { value: "remote", label: "Remote", icon: House },
            ]}
          />
          <Button size="lg" className="h-12 w-full px-6 text-body sm:w-auto" onClick={() => c.clockIn(mode)} aria-disabled={c.pending || undefined}>
            {c.busy === "in" ? <Spinner data-icon="inline-start" /> : <LogIn data-icon="inline-start" aria-hidden />}
            Clock in
          </Button>
        </div>
        <p className="text-meta text-ink-2">{TRUST_LINE}</p>
      </div>
    );
  }

  if (kind === "break") {
    return (
      <Button size="lg" className="h-12 w-full px-6 text-body sm:w-auto" onClick={() => c.endBreak()} aria-disabled={c.pending || undefined}>
        {c.busy === "endbreak" ? <Spinner data-icon="inline-start" /> : <Play data-icon="inline-start" aria-hidden />}
        End break
      </Button>
    );
  }

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
      <Button variant="tonal" size="lg" className="h-12 w-full px-6 text-body sm:w-auto" onClick={() => c.startBreak("break")} aria-disabled={c.pending || undefined}>
        {c.busy === "break" ? <Spinner data-icon="inline-start" /> : <Coffee data-icon="inline-start" aria-hidden />}
        Take a break
      </Button>
      <p className="text-meta text-ink-2">
        <span className="hidden lg:inline">Lunch, prayer break and Clock out are in the Working button at the top.</span>
        <span className="lg:hidden">Lunch, prayer break and Clock out are in the Clock button below.</span>
      </p>
    </div>
  );
}
