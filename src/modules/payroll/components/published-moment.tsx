"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

const KEY = (runId: string) => `kw-payroll-published:${runId}`;

/** Called by the Publish confirm on success: the next render of this run shows the moment once. */
export function markJustPublished(runId: string) {
  try {
    sessionStorage.setItem(KEY(runId), "1");
  } catch {}
}

/** 26 paper pieces in area colours, spread on a fixed pattern (no randomness, so it never jumps between renders). */
const COLOURS = ["var(--a-lime)", "var(--a-gold)", "var(--a-sky)", "var(--a-pink)", "var(--a-teal)", "var(--a-indigo)"];
const PIECES = Array.from({ length: 26 }, (_, i) => {
  const t = i / 25;
  return {
    left: 4 + ((i * 37) % 92),
    dx: Math.round((t - 0.5) * 160),
    rot: ((i * 53) % 300) - 150,
    dur: 900 + ((i * 97) % 500),
    delay: (i % 6) * 30,
    colour: COLOURS[i % COLOURS.length],
    tall: i % 3 === 0,
  };
});

const CSS = `
.kw-pub-check path{stroke-dasharray:24;stroke-dashoffset:24;animation:kw-pub-draw var(--dur-check) var(--ease-out) 120ms forwards}
.kw-pub-ring{transform:scale(.9);opacity:0;animation:kw-pub-pop var(--dur-check) var(--ease-out) forwards}
.kw-pub-piece{position:absolute;top:-8px;width:8px;height:6px;border-radius:2px;opacity:0;animation:kw-pub-fall var(--d) var(--ease-out) var(--w) forwards}
@keyframes kw-pub-draw{to{stroke-dashoffset:0}}
@keyframes kw-pub-pop{to{transform:scale(1);opacity:1}}
@keyframes kw-pub-fall{0%{opacity:1;transform:translate(0,0) rotate(0)}80%{opacity:1}100%{opacity:0;transform:translate(var(--x),180px) rotate(var(--r))}}
@media (prefers-reduced-motion: reduce){.kw-pub-check path{stroke-dashoffset:0;animation:none}.kw-pub-ring{transform:none;opacity:1;animation:none}}
html[data-motion="reduce"] .kw-pub-check path{stroke-dashoffset:0;animation:none}
html[data-motion="reduce"] .kw-pub-ring{transform:none;opacity:1;animation:none}
`;

/**
 * Payroll published (DIRECTION-V3 §8 moment 6 + V3-DECISIONS D3): shown ONCE, right after this person
 * publishes. A check that draws itself and "18 salary slips are out.", plus one burst of paper in area
 * colours that the shared `[data-celebration]` rule removes under Reduce motion or when celebrations
 * are switched off. Nothing loops; the message stays until dismissed and never covers an action.
 */
export function PublishedMoment({ runId, count, month }: { runId: string; count: number; month: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let id = 0;
    try {
      if (sessionStorage.getItem(KEY(runId))) {
        sessionStorage.removeItem(KEY(runId));
        // Next frame: the moment arrives after the refreshed page has painted, never during hydration.
        id = requestAnimationFrame(() => setShow(true));
      }
    } catch {}
    return () => cancelAnimationFrame(id);
  }, [runId]);
  if (!show) return null;
  return (
    <section role="status" aria-label="Salary slips published" className="relative overflow-hidden rounded-[var(--r-card)] border border-[color-mix(in_oklab,var(--ok-solid)_35%,transparent)] bg-ok-bg px-5 py-4 md:px-6">
      <style>{CSS}</style>
      <div aria-hidden data-celebration className="pointer-events-none absolute inset-x-0 top-0 h-full">
        {PIECES.map((p, i) => (
          <span
            key={i}
            className="kw-pub-piece"
            style={{ left: `${p.left}%`, background: p.colour, height: p.tall ? 10 : 6, ["--x" as string]: `${p.dx}px`, ["--r" as string]: `${p.rot}deg`, ["--d" as string]: `${p.dur}ms`, ["--w" as string]: `${p.delay}ms` }}
          />
        ))}
      </div>
      <div className="relative flex items-start gap-4">
        <svg aria-hidden viewBox="0 0 32 32" className="kw-pub-ring size-10 shrink-0 rounded-full bg-surface text-ok-ink">
          <circle cx="16" cy="16" r="15" fill="none" stroke="currentColor" strokeWidth="2" opacity=".35" />
          <g className="kw-pub-check">
            <path d="M10 16.5l4 4 8-9" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </svg>
        <div className="min-w-0 flex-1">
          <p className="font-brand text-[1.375rem] leading-tight font-semibold text-ink">
            {count} salary {count === 1 ? "slip is" : "slips are"} out.
          </p>
          <p className="mt-1 text-body text-ink-2">Everyone has an email and sees their {month} slip on Home. Their PDFs finish in a minute or two.</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => setShow(false)}>
          <X aria-hidden />
        </Button>
      </div>
    </section>
  );
}
