"use client";

import { CircleCheck, Hourglass } from "lucide-react";
import { UserAvatar } from "@/components/shell/user-avatar";

/**
 * A live sample beside the Appearance switches (SURFACE-GUIDE §15: "Text size Default/Large with a live
 * sample sentence"). It is made of the same tokens as the app, so High contrast, Large text and the theme
 * change it the moment they are switched. Presentational only.
 */
export function TextSizeSample() {
  return (
    <aside aria-labelledby="sample-title" className="kw-card self-start p-5 md:p-6">
      <h2 id="sample-title" className="text-meta font-semibold text-ink-2">
        Preview
      </h2>
      <div className="mt-3 space-y-3" aria-hidden>
        <div className="flex items-center gap-3">
          <UserAvatar name="Leah Fischer" size="sm" />
          <div className="min-w-0">
            <p className="text-ui font-semibold text-ink">Leah Fischer</p>
            <p className="text-meta text-ink-2">Annual leave · Thu, Dec 3 – Fri, Dec 4</p>
          </div>
        </div>
        <p className="text-body text-ink">Your leave request is approved. Enjoy your time off.</p>
        <div className="flex flex-wrap gap-2">
          <span className="kw-status" data-tone="ok">
            <CircleCheck /> Approved
          </span>
          <span className="kw-status" data-tone="wait">
            <Hourglass /> Waiting
          </span>
        </div>
      </div>
      <p className="mt-4 border-t border-line pt-3 text-meta text-ink-2">This sample changes as you switch the settings.</p>
    </aside>
  );
}
