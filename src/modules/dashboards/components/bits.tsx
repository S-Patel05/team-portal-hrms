import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";

/** "All n →" in a widget head: the one quiet affordance every widget shares (DIRECTION.md §5.2). */
export function MoreLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="rounded-[6px] px-1.5 py-1 text-ui font-medium text-signal-text fine:hover:bg-signal-soft">
      {children} →
    </Link>
  );
}

/**
 * Figure strip: several figures in one ruled row (the week strip pattern, §5.13), never a
 * grid of tiles. Each cell is label in Muted over a tabular figure in Ink with the unit beside it.
 */
export function FigureStrip({ children, className, ...rest }: React.ComponentProps<"dl">) {
  return (
    <dl className={cn("-mx-5 grid grid-flow-col auto-cols-fr divide-x divide-line border-y border-line px-5 max-md:-mx-4 max-md:px-4", className)} {...rest}>
      {children}
    </dl>
  );
}

export function FigureCell({ label, value, unit, note, href, current, className }: { label: ReactNode; value: ReactNode; unit?: ReactNode; note?: ReactNode; href?: string; current?: boolean; className?: string }) {
  const figure = (
    <span className="flex items-baseline gap-1.5">
      <span className={cn("kw-figure-sm text-[1.375rem] text-ink", current && "font-semibold")}>{value}</span>
      {unit && <span className="text-cell text-ink-muted">{unit}</span>}
    </span>
  );
  return (
    <div className={cn("min-w-0 py-3 first:pl-0 [&:not(:first-child)]:pl-4", className)}>
      <dt className={cn("truncate text-cell", current ? "text-ink" : "text-ink-muted")}>{label}</dt>
      <dd className="mt-1">
        {href ? (
          <Link href={href} className="rounded-xs fine:hover:underline">
            {figure}
          </Link>
        ) : (
          figure
        )}
        {note && <span className="mt-0.5 block truncate text-cell text-ink-muted">{note}</span>}
      </dd>
    </div>
  );
}

/**
 * Meter (§5.13): a single 6px Ink bar on a Line track with the value typed beside it by the
 * caller. Never a progress ring, never coloured. `aria-hidden`: the figure next to it is the
 * accessible value.
 */
export function Meter({ value, max, className, tone = "ink" }: { value: number; max: number; className?: string; tone?: "ink" | "muted" }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <span aria-hidden className={cn("block h-2 w-full overflow-hidden rounded-full bg-slab-2", className)}>
      <span className={cn("block h-full rounded-full", tone === "ink" ? "bg-chart-1" : "bg-ink-subtle/60")} style={{ width: `${pct}%` }} />
    </span>
  );
}

/**
 * Stage stepper (§13.5): stages drawn on one hairline. Done = filled Ink circle, current = Ink
 * ring with the word in Ink 500, ahead = Line circle with the word in Muted. Labels sit under
 * the marks; the accessible name states "stage n of m".
 */
export function Stepper({ stages, current, className }: { stages: { key: string; label: string; note?: string }[]; current: number; className?: string }) {
  return (
    <ol className={cn("relative grid auto-cols-fr grid-flow-col gap-1", className)} aria-label={`Stage ${current + 1} of ${stages.length}: ${stages[current]?.label ?? ""}`}>
      <span aria-hidden className="absolute top-[5px] right-0 left-0 h-px bg-line-strong" />
      {stages.map((s, i) => {
        const state = i < current ? "done" : i === current ? "current" : "ahead";
        return (
          <li key={s.key} className="relative min-w-0 pt-5" aria-current={state === "current" ? "step" : undefined}>
            <span
              aria-hidden
              className={cn(
                "absolute top-0 left-0 size-[11px] rounded-full ring-2 ring-slab",
                state === "done" && "bg-ok-dot",
                state === "current" && "bg-slab shadow-[inset_0_0_0_3px_var(--signal)]",
                state === "ahead" && "bg-slab shadow-[inset_0_0_0_1px_var(--line-strong)]",
              )}
            />
            {/* Phones: only the current stage is named; the marks still show where the run is. */}
            <span className={cn("block truncate text-micro", state === "current" ? "font-semibold text-ink" : state === "done" ? "font-normal text-ink-muted max-sm:sr-only" : "font-normal text-ink-subtle max-sm:sr-only")}>{s.label}</span>
            {s.note && <span className="tabular block truncate text-micro font-normal text-ink-muted">{s.note}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** A Bad/Warn/Ok word with its glyph on a 40px row inside a ledger (inline error / notice row). */
export function NoticeRow({ tone, children, action, href, className }: { tone: "bad" | "warn" | "ok" | "muted"; children: ReactNode; action?: ReactNode; href?: string; className?: string }) {
  const Icon = tone === "bad" ? CircleAlert : tone === "warn" ? TriangleAlert : tone === "ok" ? CircleCheck : Info;
  const inner = (
    <>
      <span className="flex min-w-0 items-center gap-2.5">
        <Icon aria-hidden className={cn("size-4 shrink-0", tone === "bad" ? "text-bad" : tone === "warn" ? "text-warn" : tone === "ok" ? "text-ok" : "text-ink-subtle")} />
        <span className={cn("min-w-0 truncate text-cell", tone === "bad" ? "text-bad" : tone === "warn" ? "text-warn" : "text-ink")}>{children}</span>
      </span>
      {action && <span className="shrink-0 text-cell">{action}</span>}
    </>
  );
  const cls = cn("ledger-row min-h-10", href && "ledger-row--link", className);
  return href ? (
    <Link href={href} className={cls}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

export type LaneSegment = { from: number; to: number; kind: "shift" | "worked" | "break" };

/**
 * Swimlane (§13.5): one person's day on a 24-hour strip in the viewer's zone. Shift window as a
 * Line-strong band, worked time in Ink, an open break in Muted, "now" as a 2px Ink tick. The
 * row's words carry the state; the lane is `aria-hidden`.
 */
export function Lane({ segments, now, className }: { segments: LaneSegment[]; now: number; className?: string }) {
  return (
    <span aria-hidden className={cn("relative block h-2 w-full overflow-hidden rounded-full bg-slab-2", className)}>
      {segments.map((s, i) => (
        <span
          key={i}
          className={cn("absolute inset-y-0", s.kind === "shift" && "bg-line-strong/70", s.kind === "worked" && "bg-ok-dot", s.kind === "break" && "bg-warn-dot/70")}
          style={{ left: `${(s.from / 1440) * 100}%`, width: `${Math.max(0.3, ((s.to - s.from) / 1440) * 100)}%` } as CSSProperties}
        />
      ))}
      <span className="absolute inset-y-[-2px] w-0.5 bg-signal" style={{ left: `calc(${(now / 1440) * 100}% - 1px)` }} />
    </span>
  );
}

/** Hour marks for a set of lanes: 00 · 06 · 12 · 18 · 24 in the viewer's zone, with the other zone's hour under each. */
export function LaneScale({ otherOffsetMinutes, className }: { otherOffsetMinutes: number; className?: string }) {
  const marks = [0, 6, 12, 18, 24];
  const other = (h: number) => {
    const m = (((h * 60 + otherOffsetMinutes) % 1440) + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, "0")}`;
  };
  return (
    <div aria-hidden className={cn("relative h-7 text-micro font-normal text-ink-muted", className)}>
      {marks.map((h) => (
        <span key={h} className={cn("absolute top-0 flex flex-col leading-tight", h === 0 ? "left-0" : h === 24 ? "right-0 items-end" : "-translate-x-1/2")} style={h !== 0 && h !== 24 ? { left: `${(h / 24) * 100}%` } : undefined}>
          <span className="tabular">{String(h % 24).padStart(2, "0")}</span>
          <span className="tabular text-ink-subtle">{other(h)}</span>
        </span>
      ))}
    </div>
  );
}

/** Minutes since local midnight of `instant` in `timeZone` (0–1439). */
export function minutesOfDay(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).formatToParts(instant);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

/** Offset of `other` relative to `zone` at `at`, in minutes (EST is −630 from IST in winter). */
export function zoneOffsetMinutes(zone: string, other: string, at: Date): number {
  const a = minutesOfDay(at, zone);
  const b = minutesOfDay(at, other);
  let d = b - a;
  if (d > 720) d -= 1440;
  if (d < -720) d += 1440;
  return d;
}

/**
 * Clip an instant range onto the viewer's current day (midnight to midnight in `timeZone`),
 * splitting a window that wraps midnight into two segments.
 */
export function daySegments(start: Date | null, end: Date | null, now: Date, timeZone: string, kind: LaneSegment["kind"]): LaneSegment[] {
  if (!start) return [];
  const nowMin = minutesOfDay(now, timeZone);
  const endInstant = end ?? now;
  const span = Math.max(0, Math.min(1440, (endInstant.getTime() - start.getTime()) / 60_000));
  // Where the start sits relative to the viewer's midnight, in minutes before now.
  const sinceStart = (now.getTime() - start.getTime()) / 60_000;
  const from = nowMin - sinceStart;
  const to = from + span;
  const out: LaneSegment[] = [];
  const clip = (a: number, b: number) => {
    const lo = Math.max(0, a);
    const hi = Math.min(1440, b);
    if (hi > lo) out.push({ from: lo, to: hi, kind });
  };
  clip(from, to);
  // A window that began before this day's midnight (or runs past it) shows its remainder wrapped.
  if (from < 0) clip(from + 1440, Math.min(to + 1440, 1440));
  if (to > 1440) clip(0, to - 1440);
  return out;
}
