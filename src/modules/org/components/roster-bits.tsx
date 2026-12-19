"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Mail, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { PresenceGlyph } from "@/components/shell/glyphs";
import { UserAvatar } from "@/components/shell/user-avatar";
import { cityOf } from "@/components/shell/city";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { cn } from "@/lib/utils";
import type { DirectoryEntry } from "../services/directory";
import type { PresenceView } from "../presence-adapter";
import { LocalTime, PresenceLabel, clockIn, presenceStatus, shiftLabel, untilLabel, useMinuteClock, workingNow, zoneShort } from "./time-and-presence";

/** Registers "Message {name}" as the phone bar's node on people screens (§10). Renders nothing. */
export function MessageNode({ email, name }: { email: string; name: string }) {
  useMobileNode({
    label: `Message ${name}`,
    icon: Mail,
    when: ["people"],
    onSelect: () => {
      window.location.href = `mailto:${email}`;
    },
  });
  return null;
}

/** `matchMedia` as state; false until mounted so server and first client render agree. */
export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatches(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return matches;
}

export function scheduleOf(e: DirectoryEntry) {
  return { start: e.workStart, end: e.workEnd, days: e.workDays, timezone: e.workTimezone };
}

export function whereOf(e: { city: string | null; timezone: string }) {
  return e.city ?? cityOf(e.timezone);
}

/** "New York · 17:42" as one figure; Muted when the person is off their hours. */
export function WhereLocalTime({ entry, initialIso, className }: { entry: DirectoryEntry; initialIso: string; className?: string }) {
  const now = useMinuteClock(initialIso);
  const on = workingNow(now, entry.timezone, scheduleOf(entry));
  return (
    <span className={cn("tabular inline-flex items-center gap-1.5 whitespace-nowrap", on === false ? "text-ink-muted" : "text-ink", className)} suppressHydrationWarning>
      <span className="truncate">{whereOf(entry)}</span>
      <span aria-hidden className="text-ink-muted">
        ·
      </span>
      <time dateTime={now.toISOString()} suppressHydrationWarning>
        {clockIn(entry.timezone, now)}
      </time>
    </span>
  );
}

/** The one sentence under a person's name: what is true for them right now. */
export function presenceSentence(p: PresenceView | null, timeZone: string) {
  if (!p) return "No status yet.";
  const until = untilLabel(p.until, timeZone);
  return `${p.label} now${p.message ? ` · ${p.message}` : ""}${until ? ` · until ${until} ${zoneShort(timeZone, new Date())}` : ""}.`;
}

/**
 * Person pane (DIRECTION.md §11.4): the detail beside the directory on desktop, a sheet below
 * 1024px. Head (avatar · name · role), the presence sentence, ledger facts with cross-links,
 * and the screen's node: Message.
 */
export function PersonPane({
  entry,
  presence,
  initialIso,
  viewerId,
  onClose,
  as = "aside",
}: {
  entry: DirectoryEntry;
  presence: PresenceView | null;
  initialIso: string;
  viewerId: string;
  onClose?: () => void;
  as?: "aside" | "div";
}) {
  const now = useMinuteClock(initialIso);
  const shift = shiftLabel(scheduleOf(entry), entry.timezone, now);
  const Tag = as;
  const primary = entry.teams.find((t) => t.isPrimary) ?? entry.teams[0];
  const lead = entry.teams.filter((t) => t.isLead);
  return (
    <Tag aria-label={`${entry.name}, ${entry.designation}`} className="flex min-w-0 flex-col gap-5">
      <header className="flex items-start gap-4">
        <UserAvatar name={entry.name} src={entry.photoUrl} size="lg" presence={presence ? <PresenceGlyph status={presenceStatus(presence)} size={10} /> : undefined} />
        <div className="min-w-0 flex-1">
          <h2 className="kw-head text-ink">
            {entry.name}
            {entry.id === viewerId && <span className="ml-2 font-sans text-cell font-normal tracking-normal text-ink-muted">you</span>}
          </h2>
          <p className="mt-1 text-cell text-ink-muted">
            {entry.designation}
            {entry.pronouns ? ` · ${entry.pronouns}` : ""}
          </p>
        </div>
        {onClose && (
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close" className="-mt-1 -mr-2 text-ink-muted">
            <X />
          </Button>
        )}
      </header>

      <p className="flex items-start gap-2 text-body text-ink">
        <PresenceGlyph status={presence ? presenceStatus(presence) : "offline"} size={10} className="mt-[0.45em]" />
        <span>
          {presenceSentence(presence, entry.timezone)} {whereOf(entry)} · <LocalTime timeZone={entry.timezone} initialIso={initialIso} schedule={scheduleOf(entry)} showZone={false} showWorking={false} className="text-body" />
          {shift ? ` · shift ${shift}` : " · no shift on record"}.
        </span>
      </p>

      <Ledger>
        <LedgerRow
          label="Team"
          value={
            entry.teams.length === 0 ? (
              <span className="text-ink-muted">No team</span>
            ) : (
              <span className="flex flex-wrap justify-end gap-x-2 gap-y-0.5 text-right">
                {entry.teams.map((t) => (
                  <Link key={t.id} href={`/teams/${t.id}`} className="rounded-xs underline decoration-line-strong underline-offset-[0.2em] fine:hover:decoration-ink">
                    {t.name}
                    {t.isLead ? <span className="text-ink-muted no-underline"> · lead</span> : null}
                  </Link>
                ))}
              </span>
            )
          }
        />
        <LedgerRow label="Department" value={entry.department} />
        <LedgerRow label="Where" value={[entry.city, entry.country].filter(Boolean).join(", ") || cityOf(entry.timezone)} />
        <LedgerRow label="Local time" value={<LocalTime timeZone={entry.timezone} initialIso={initialIso} schedule={scheduleOf(entry)} className="text-body" />} />
        <LedgerRow label="Shift" value={shift ? <>{shift}{entry.shiftName ? <span className="text-ink-muted"> · {entry.shiftName}</span> : null}</> : <span className="text-ink-muted">Not set</span>} />
        <LedgerRow
          label="Email"
          value={
            <a href={`mailto:${entry.email}`} className="rounded-xs underline decoration-line-strong underline-offset-[0.2em] fine:hover:decoration-ink">
              {entry.email}
            </a>
          }
        />
        {entry.phone && (
          <LedgerRow
            label="Phone"
            value={
              <a href={`tel:${entry.phone.replace(/\s+/g, "")}`} className="tabular rounded-xs underline decoration-line-strong underline-offset-[0.2em] fine:hover:decoration-ink">
                {entry.phone}
              </a>
            }
          />
        )}
        <LedgerRow label="Employee id" value={<span className="tabular">{entry.code}</span>} />
      </Ledger>

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <Button variant="node" asChild>
          <a href={`mailto:${entry.email}`}>Message</a>
        </Button>
        <Link href={`/directory/${entry.id}`} className="rounded-xs text-ui text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline">
          Open profile →
        </Link>
        {primary && lead.length === 0 && <span className="ml-auto text-cell text-ink-muted">Primary team · {primary.name}</span>}
      </div>
    </Tag>
  );
}

/** The person pane as a sheet below 1024px: an 82dvh bottom sheet on phones, a side panel on tablets. */
export function PersonSheet({ open, onOpenChange, title, description, children }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string; children: ReactNode }) {
  const phone = !useMediaQuery("(min-width: 768px)");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={phone ? "bottom" : "right"} className="overflow-y-auto px-5 pt-2 pb-6 md:px-6 md:pt-6">
        <SheetTitle className="sr-only">{title}</SheetTitle>
        <SheetDescription className="sr-only">{description}</SheetDescription>
        {children}
      </SheetContent>
    </Sheet>
  );
}

/** Phone row for a person: avatar · name · role, then where · time and the presence mark. */
export function PersonRowCard({ entry, presence, initialIso, onSelect, selected }: { entry: DirectoryEntry; presence: PresenceView | null; initialIso: string; onSelect: () => void; selected?: boolean }) {
  return (
    <button type="button" onClick={onSelect} aria-current={selected ? "true" : undefined} className={cn("kw-press flex w-full items-center gap-3 rounded-sm text-left", selected && "bg-wash")}>
      <UserAvatar name={entry.name} src={entry.photoUrl} size="sm" presence={presence ? <PresenceGlyph status={presenceStatus(presence)} size={10} /> : undefined} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-medium text-ink">{entry.name}</span>
        <span className="block truncate text-cell text-ink-muted">{entry.designation}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5">
        <WhereLocalTime entry={entry} initialIso={initialIso} className="text-cell" />
        <PresenceLabel presence={presence} compact size={8} />
      </span>
    </button>
  );
}
