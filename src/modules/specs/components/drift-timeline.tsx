import Link from "next/link";
import { UserAvatar } from "@/components/shell/user-avatar";
import { versionWord } from "./words";
import { DateTimeText } from "@/components/shell/date-time-text";
import { StateGlyph, type GlyphColor, type GlyphShape } from "@/components/shell/glyphs";
import { cn } from "@/lib/utils";
import type { DriftEventDTO } from "../model/dto";

/**
 * The History (formerly "drift log") drawn as a timeline (DIRECTION.md §13.5): a 1px spine, a drawn glyph per
 * event, the date in a 44px column (grouped by day), the summary in Body, and the facts
 * line in Cell. Baselines are the heavy marks (filled Ink); approvals tick, rejections slash.
 */
const MARK: Record<string, { shape: GlyphShape; color: GlyphColor }> = {
  document_created: { shape: "hollow", color: "muted" },
  version_saved: { shape: "hollow", color: "ink" },
  baseline_created: { shape: "filled", color: "ink" },
  draft_reopened: { shape: "dash", color: "muted" },
  cr_raised: { shape: "hollow", color: "muted" },
  cr_started: { shape: "half", color: "warn" },
  cr_submitted: { shape: "half", color: "warn" },
  cr_approved: { shape: "tick", color: "ok" },
  cr_rejected: { shape: "slash", color: "bad" },
  cr_withdrawn: { shape: "struck", color: "muted" },
  review_assigned: { shape: "hollow", color: "muted" },
  review_submitted: { shape: "tick", color: "ok" },
};

function dayKey(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

export function DriftTimeline({ events, timeZone, base, compact }: { events: DriftEventDTO[]; timeZone: string; base: string; compact?: boolean }) {
  const days = events.map((e) => dayKey(e.createdAt, timeZone));
  return (
    <ol className={cn("relative", compact ? "ml-1" : "ml-1 md:ml-[5.5rem]")} aria-label="Timeline">
      {events.map((e, i) => {
        const m = MARK[e.kind] ?? { shape: "hollow", color: "muted" };
        const baseline = e.kind === "baseline_created";
        const newDay = i === 0 || days[i] !== days[i - 1];
        const stats = e.stats
          ? [
              e.stats.added ? `${e.stats.added} added` : null,
              e.stats.modified ? `${e.stats.modified} changed` : null,
              e.stats.removed ? `${e.stats.removed} removed` : null,
              e.stats.requirementChanges ? `${e.stats.requirementChanges} requirement change${e.stats.requirementChanges === 1 ? "" : "s"}` : null,
            ].filter(Boolean)
          : [];
        return (
          <li key={e.id} className={cn("relative border-l border-line pl-6", i === events.length - 1 ? "pb-0" : compact ? "pb-4" : "pb-6", baseline && "border-l-line-strong")}>
            {/* the day, hanging in the left column from md */}
            {newDay && !compact && (
              <span className="mb-1 block text-meta font-semibold text-ink-2 md:absolute md:top-0.5 md:-left-[5.5rem] md:mb-0 md:w-[4.5rem] md:text-right">
                <DateTimeText value={e.createdAt} timeZone={timeZone} format="date" />
              </span>
            )}
            <span className="absolute top-[0.4rem] -left-[0.3125rem] grid size-[0.5625rem] place-items-center bg-slab" aria-hidden>
              <StateGlyph shape={m.shape} color={m.color} size={8} className={cn(baseline && "scale-125")} />
            </span>
            <p className={cn("text-body text-ink", baseline && "font-medium")}>{e.summary}</p>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-meta text-ink-2">
              <DateTimeText value={e.createdAt} timeZone={timeZone} format={compact ? "datetime" : "time"} />
              {e.actorName && (
                <span className="inline-flex items-center gap-1.5">
                  · <UserAvatar name={e.actorName} size="2xs" /> {e.actorName}
                </span>
              )}
              {e.changeRequestId && e.changeRequestKey && (
                <Link href={`${base}/changes/${e.changeRequestId}`} className="tabular rounded-[6px] font-semibold text-action-ink fine:hover:underline">
                  · {e.changeRequestKey}
                </Link>
              )}
              {e.versionId && e.versionLabel && (
                <Link href={`${base}?v=${e.versionId}`} className="rounded-[6px] font-semibold text-action-ink fine:hover:underline">
                  · Read {versionWord(e.versionLabel)}
                </Link>
              )}
              {stats.length > 0 && <span className="tabular">· {stats.join(" · ")}</span>}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
