"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDownIcon, ArrowUpIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { TimeZonePicker } from "@/components/shell/time-zone-picker";
import {
  addZone,
  canonicalZone,
  cityOfZone,
  MAX_INLINE_CLOCKS,
  MAX_ORG_TIME_ZONES,
  MAX_ZONE_LABEL,
  moveZone,
  patchZone,
  removeZone,
  setDefaultZone,
  utcOffsetLabel,
  type OrgTimeZone,
} from "@/platform/region/zones";
import { cn } from "@/lib/utils";

/** The browser's zone, read after mount (the server cannot know it). */
function useBrowserZone(): string | null {
  const [zone, setZone] = useState<string | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the browser zone is only known on the client
    setZone(canonicalZone(Intl.DateTimeFormat().resolvedOptions().timeZone));
  }, []);
  return zone;
}

/**
 * The company's time zones (Settings): an ordered list the admin builds from the full IANA list.
 * Each row names the city and its current UTC offset, takes an optional label, can be the company
 * default (exactly one) and can show in the top-bar clock. Reorder with the arrow buttons; every
 * control is a real button, switch or radio, so the list works from the keyboard.
 */
export function TimeZonesEditor({ value, onChange, error }: { value: OrgTimeZone[]; onChange: (next: OrgTimeZone[]) => void; error?: string | null }) {
  const browserZone = useBrowserZone();
  const [now, setNow] = useState<Date | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- offsets are shown for the client's "now" only
  useEffect(() => setNow(new Date()), []);
  const listRef = useRef<HTMLOListElement>(null);
  const clocks = value.filter((z) => z.clock).length;
  const full = value.length >= MAX_ORG_TIME_ZONES;
  const suggestBrowser = browserZone && !value.some((z) => z.id === browserZone) && !full;

  /** Keep focus on the moved row's same button after a reorder. */
  const move = (id: string, delta: number, which: "up" | "down") => {
    onChange(moveZone(value, id, delta));
    requestAnimationFrame(() => {
      const btn = listRef.current?.querySelector<HTMLButtonElement>(`[data-zone="${CSS.escape(id)}"][data-move="${which}"]`);
      (btn && !btn.disabled ? btn : listRef.current?.querySelector<HTMLButtonElement>(`[data-zone="${CSS.escape(id)}"][data-move]:not(:disabled)`))?.focus();
    });
  };

  return (
    <div className="space-y-3 sm:col-span-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p id="tz-head" className="text-ui text-ink">
          Time zones
        </p>
        <p className="text-cell text-ink-muted">
          {value.length} of {MAX_ORG_TIME_ZONES} · {clocks} in the top-bar clock{clocks > MAX_INLINE_CLOCKS ? ` (${MAX_INLINE_CLOCKS} shown, the rest in a menu)` : ""}
        </p>
      </div>
      <p id="tz-help" className="max-w-[65ch] text-cell text-ink-muted">
        The default zone counts &ldquo;today&rdquo; for the books, payroll dates and company-wide reminders, and new people start in it. Each person&rsquo;s attendance, EOD reports and leave days follow their own zone.
      </p>

      {value.length === 0 ? (
        <p role="status" className="rounded-sm border border-dashed border-line-strong px-4 py-3 text-ui text-ink-2">
          No time zones yet. Until you add one, every day counts in UTC.
        </p>
      ) : (
        <ol ref={listRef} aria-labelledby="tz-head" aria-describedby="tz-help" className="divide-y divide-line rounded-sm border border-line">
          {value.map((z, i) => {
            const city = cityOfZone(z.id);
            const labelId = `tz-label-${i}`;
            return (
              <li key={z.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-3 py-3 md:grid-cols-[minmax(11rem,1.2fr)_minmax(0,1fr)_auto_auto_auto]">
                <div className="min-w-0">
                  <p className="truncate text-body font-medium text-ink">
                    {city}
                    {z.isDefault && <span className="ml-2 rounded-xs bg-signal-soft px-1.5 py-0.5 text-micro font-medium text-ink">Default</span>}
                  </p>
                  <p className="tabular text-cell text-ink-muted" suppressHydrationWarning>
                    <span className="break-words">{z.id}</span>
                    {now && <span className="whitespace-nowrap"> · {utcOffsetLabel(z.id, now)}</span>}
                  </p>
                </div>
                <div className="col-span-2 min-w-0 md:col-span-1">
                  <label htmlFor={labelId} className="sr-only">
                    Label for {city}
                  </label>
                  <Input
                    id={labelId}
                    value={z.label ?? ""}
                    maxLength={MAX_ZONE_LABEL}
                    placeholder="Label (optional)"
                    onChange={(e) => onChange(patchZone(value, z.id, { label: e.target.value || null }))}
                    className="h-9"
                  />
                </div>
                <label className="flex min-h-9 cursor-pointer items-center gap-2 text-ui text-ink-2">
                  <input
                    type="radio"
                    name="tz-default"
                    className="size-4 accent-foreground"
                    checked={z.isDefault}
                    onChange={() => onChange(setDefaultZone(value, z.id))}
                    aria-label={`Make ${city} the company default`}
                  />
                  Default
                </label>
                <label className="flex min-h-9 cursor-pointer items-center gap-2 text-ui text-ink-2">
                  <Switch size="sm" checked={z.clock} onCheckedChange={(c) => onChange(patchZone(value, z.id, { clock: c === true }))} aria-label={`Show ${city} in the top-bar clock`} />
                  Clock
                </label>
                <div className="flex items-center gap-1 justify-self-end">
                  <Button type="button" variant="ghost" size="icon-sm" data-zone={z.id} data-move="up" disabled={i === 0} onClick={() => move(z.id, -1, "up")} aria-label={`Move ${city} up`}>
                    <ArrowUpIcon aria-hidden />
                  </Button>
                  <Button type="button" variant="ghost" size="icon-sm" data-zone={z.id} data-move="down" disabled={i === value.length - 1} onClick={() => move(z.id, 1, "down")} aria-label={`Move ${city} down`}>
                    <ArrowDownIcon aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => onChange(removeZone(value, z.id))}
                    aria-label={`Remove ${city}${z.isDefault && value.length > 1 ? ` (the next zone becomes the default)` : ""}`}
                  >
                    <XIcon aria-hidden />
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="sm:w-80">
          <label htmlFor="tz-add" className="sr-only">
            Add a time zone
          </label>
          <TimeZonePicker id="tz-add" value={null} exclude={value.map((z) => z.id)} placeholder={full ? `The most is ${MAX_ORG_TIME_ZONES} zones` : "Add a time zone"} disabled={full} invalid={Boolean(error)} onChange={(id) => onChange(addZone(value, id))} />
        </div>
        {suggestBrowser && (
          <Button type="button" variant="outline" size="sm" onClick={() => onChange(addZone(value, browserZone))}>
            Add {cityOfZone(browserZone)} (your browser&rsquo;s zone)
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className={cn("flex items-center gap-1.5 text-cell text-bad")}>
          <span className="glyph" data-shape="slash" aria-hidden />
          {error}
        </p>
      )}
    </div>
  );
}
