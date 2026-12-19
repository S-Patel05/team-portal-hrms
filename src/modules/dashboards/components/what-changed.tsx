"use client";

import { useState } from "react";
import { Clock, Inbox, Palette, Search, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AreaTile } from "@/components/shell/area-tile";
import { openHelp } from "@/components/shell/help-events";

import { WHAT_CHANGED_COOKIE } from "../home-cookies";

/**
 * "What changed" (V3-DECISIONS D5): everyone moves to the new design at once, so Home shows this card
 * one time. Five plain lines on where things are now, then Got it. The server reads the cookie, so the
 * card never flashes back after it is dismissed. No old/new toggle.
 */
export function WhatChangedCard() {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;

  const dismiss = () => {
    document.cookie = `${WHAT_CHANGED_COOKIE}=1; path=/; max-age=${60 * 60 * 24 * 730}; samesite=lax`;
    setHidden(true);
  };

  const lines: { icon: typeof Clock; text: string; phone?: string }[] = [
    { icon: Sparkles, text: "Home now starts with one sentence about your day and the one thing to do next." },
    { icon: Clock, text: "Clock in, breaks and clock out are in the Clock button at the top of every page.", phone: "Clock in, breaks and clock out are in the Clock button in the middle of the bottom bar." },
    { icon: Inbox, text: "Inbox holds everything that needs you. Each request shows the dates, the balance and who else is out." },
    { icon: Search, text: "Press ⌘K (Ctrl K on Windows) to find any page by its name. Press ? to see every shortcut.", phone: "Tap the search icon to find any page by its name. Menu lists every page." },
    { icon: Palette, text: "Pick Light, Dark, High contrast or larger text from your picture in the corner." },
  ];

  return (
    <section aria-labelledby="what-changed-title" className="slab px-5 py-5 md:px-6">
      <div className="flex items-start gap-4">
        <AreaTile icon={Sparkles} hue="indigo" size="md" className="hidden sm:grid" />
        <div className="min-w-0 flex-1">
          <h2 id="what-changed-title" className="kw-sub text-ink">
            the portal has a new look
          </h2>
          <p className="mt-0.5 text-ui font-normal text-ink-2">Everything you used is still here. This is where things are now.</p>
          <ul className="mt-4 grid gap-x-8 gap-y-2.5 lg:grid-cols-2">
            {lines.map(({ icon: Icon, text, phone }) => (
              <li key={text} className="flex items-start gap-2.5 text-body text-ink">
                <Icon aria-hidden className="mt-0.5 size-[1.125rem] shrink-0 text-a-indigo" />
                {phone ? (
                  <span className="min-w-0">
                    <span className="lg:hidden">{phone}</span>
                    <span className="hidden lg:inline">{text}</span>
                  </span>
                ) : (
                  <span className="min-w-0">{text}</span>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={dismiss}>
              Got it
            </Button>
            <Button variant="ghost" onClick={() => openHelp("start")}>
              Open Help
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
