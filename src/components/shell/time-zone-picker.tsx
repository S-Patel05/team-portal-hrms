"use client";

import { useMemo, useState } from "react";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandMeta } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { allTimeZoneIds, cityOfZone, utcOffsetLabel } from "@/platform/region/zones";
import { cn } from "@/lib/utils";
import { useRegion } from "./region-context";

export interface TimeZoneOption {
  id: string;
  /** A name the company gave the zone ("London office"). */
  label?: string | null;
}

/** The company's zones (Settings), for `suggested`: listed first in every picker. */
export function useCompanyZoneOptions(): TimeZoneOption[] {
  const region = useRegion();
  return useMemo(() => region.timeZones.map((z) => ({ id: z.id, label: z.label })), [region.timeZones]);
}

/** "London · Europe/London" for the trigger and screen readers. */
export function zoneOptionText(id: string, label?: string | null): string {
  const city = cityOfZone(id);
  return label ? `${label} (${city})` : id === city ? id : `${city} · ${id}`;
}

/**
 * Searchable picker over every IANA time zone the browser knows (`Intl.supportedValuesOf`), each
 * row showing the city, the id and the current UTC offset. `suggested` (the company's zones) is
 * listed first. Keyboard: Enter or Space opens it, typing filters, arrows move, Enter picks,
 * Escape closes and returns focus to the trigger.
 */
export function TimeZonePicker({
  id,
  value,
  onChange,
  suggested = [],
  exclude = [],
  placeholder = "Choose a time zone",
  invalid,
  disabled,
  className,
  "aria-describedby": describedBy,
}: {
  id?: string;
  value: string | null;
  onChange: (zone: string) => void;
  suggested?: readonly TimeZoneOption[];
  exclude?: readonly string[];
  placeholder?: string;
  invalid?: boolean;
  disabled?: boolean;
  className?: string;
  "aria-describedby"?: string;
}) {
  const [open, setOpen] = useState(false);
  const rows = useMemo(() => {
    if (!open) return null;
    const now = new Date();
    const skip = new Set(exclude);
    const top = suggested.filter((z) => !skip.has(z.id));
    const topIds = new Set(top.map((z) => z.id));
    const all = allTimeZoneIds()
      .filter((z) => !skip.has(z) && !topIds.has(z))
      .map((z) => ({ id: z, label: null as string | null }));
    const withOffset = (z: TimeZoneOption) => ({ id: z.id, label: z.label ?? null, offset: utcOffsetLabel(z.id, now) });
    return { top: top.map(withOffset), all: all.map(withOffset) };
  }, [open, suggested, exclude]);
  const current = value ? suggested.find((z) => z.id === value) : undefined;

  const pick = (zone: string) => {
    onChange(zone);
    setOpen(false);
  };
  const item = (z: { id: string; label: string | null; offset: string }) => (
    <CommandItem key={z.id} value={`${z.id} ${cityOfZone(z.id)} ${z.label ?? ""} ${z.offset}`} onSelect={() => pick(z.id)} className="min-h-10">
      <CheckIcon className={cn("size-4", z.id === value ? "opacity-100" : "opacity-0")} aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        {z.label ? `${z.label} · ` : ""}
        {cityOfZone(z.id)}
        {z.id !== cityOfZone(z.id) && <span className="ml-1.5 font-normal text-ink-2">{z.id}</span>}
      </span>
      <CommandMeta className="tabular shrink-0">{z.offset}</CommandMeta>
    </CommandItem>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        className={cn(
          "flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-sm border border-control-line bg-slab-2 px-2.5 text-left text-body text-ink outline-none transition-[border-color,background-color] duration-(--dur-ui) ease-out coarse:h-11",
          "focus-visible:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-45 aria-invalid:border-bad",
          className,
        )}
      >
        <span className={cn("min-w-0 truncate", !value && "text-ink-3")}>{value ? zoneOptionText(value, current?.label) : placeholder}</span>
        <ChevronsUpDownIcon className="size-4 shrink-0 text-ink-2" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(26rem,calc(100vw-2rem))] gap-0 overflow-hidden p-0">
        <Command loop className="rounded-none">
          <CommandInput placeholder="Search a city, zone or UTC offset" aria-label="Search time zones" />
          <CommandList className="max-h-[min(20rem,50vh)]">
            <CommandEmpty>No time zone matches.</CommandEmpty>
            {rows && rows.top.length > 0 && <CommandGroup heading="Company time zones">{rows.top.map(item)}</CommandGroup>}
            {rows && <CommandGroup heading="All time zones">{rows.all.map(item)}</CommandGroup>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
