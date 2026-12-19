"use client";

import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { StateGlyph } from "./glyphs";
import { stopViewAsAction } from "./actions";

/** View-as banner (DIRECTION.md §6.5): a 36px Slab 2 strip, Warn half-circle glyph, one sentence, Stop. Not orange. */
export function ViewAsBanner({ targetName, impersonatorName }: { targetName: string; impersonatorName: string }) {
  const [pending, start] = useTransition();
  return (
    <div role="status" className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-slab-2 px-4 py-1.5 text-cell text-ink md:px-8">
      <StateGlyph shape="half" color="warn" />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium">Viewing as {targetName}</span>
        <span className="text-ink-muted"> · actions run as {impersonatorName}, every page is audited</span>
      </span>
      <Button
        size="sm"
        variant="quiet"
        aria-disabled={pending || undefined}
        onClick={() =>
          start(async () => {
            await stopViewAsAction({});
            // Full reload on purpose: the session/actor changed, so every cached RSC payload is stale.
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination
            window.location.assign("/dashboard");
          })
        }
      >
        Stop
      </Button>
    </div>
  );
}
