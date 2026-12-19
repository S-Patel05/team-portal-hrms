import { cn } from "@/lib/utils";
import { zoneAbbreviation } from "@/platform/time";

type Style = "date" | "datetime" | "time" | "relative" | "weekday";

const OPTIONS: Record<Exclude<Style, "relative">, Intl.DateTimeFormatOptions> = {
  date: { day: "numeric", month: "short", year: "numeric" },
  datetime: { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" },
  time: { hour: "numeric", minute: "2-digit" },
  weekday: { weekday: "short", day: "numeric", month: "short" },
};

function relative(d: Date, now: Date) {
  const diff = (d.getTime() - now.getTime()) / 1000;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (abs < 45) return "just now";
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), "day");
  return null;
}

/**
 * Timezone-aware date/time. ALWAYS pass the zone the reader cares about (actor.timezone,
 * or the shift's anchor zone). `showZone` appends the zone (EST, IST …); `alsoIn` shows a second zone
 * ("9:00 AM EST · 7:30 PM IST").
 */
export function DateTimeText({
  value,
  timeZone,
  format = "datetime",
  showZone,
  alsoIn,
  className,
  now,
}: {
  value: Date | string | number | null | undefined;
  timeZone: string;
  format?: Style;
  showZone?: boolean;
  alsoIn?: string;
  className?: string;
  now?: Date;
}) {
  if (value === null || value === undefined) return <span className={cn("text-subtle-foreground", className)}>—</span>;
  const d = value instanceof Date ? value : new Date(value);
  const fmt = (tz: string, style: Exclude<Style, "relative">) => new Intl.DateTimeFormat("en-US", { ...OPTIONS[style], timeZone: tz }).format(d);
  const full = `${fmt(timeZone, "datetime")} ${zoneAbbreviation(timeZone, d)}`;
  let text: string;
  if (format === "relative") {
    text = relative(d, now ?? new Date()) ?? fmt(timeZone, "date");
  } else {
    text = fmt(timeZone, format);
    if (showZone && format !== "date" && format !== "weekday") text += ` ${zoneAbbreviation(timeZone, d)}`;
  }
  return (
    <time
      dateTime={d.toISOString()}
      title={full}
      className={cn("tabular whitespace-nowrap", className)}
      // "9 minutes ago" reads the clock: when a client component is server-rendered and then
      // hydrated across a minute boundary the text differs ("10 minutes ago"). Keep the server
      // text instead of failing hydration; the exact instant is in `dateTime` and `title`.
      suppressHydrationWarning={format === "relative"}
    >
      {text}
      {alsoIn && alsoIn !== timeZone && (
        <span className="text-muted-foreground">
          {" · "}
          {fmt(alsoIn, format === "date" || format === "weekday" ? format : "time")} {zoneAbbreviation(alsoIn, d)}
        </span>
      )}
    </time>
  );
}
