import { isValidTimeZone, zoneOffsetMinutes } from "@/platform/time";

/**
 * The organisation's time zones: an ordered list the admin builds in Settings (no zone is
 * assumed). Exactly one is the company default ("today" for company-wide jobs, the books,
 * and the starting zone of new people); each can show in the top-bar clock. Pure and
 * client-safe: the settings editor and the server both apply these rules.
 */
export interface OrgTimeZone {
  /** IANA id, e.g. "Europe/London". */
  id: string;
  /** Optional display name ("London office"); null = the city from the id. */
  label: string | null;
  /** Shown in the top-bar clock. */
  clock: boolean;
  /** The company default zone (exactly one per list). */
  isDefault: boolean;
}

/** Most zones a company may list. */
export const MAX_ORG_TIME_ZONES = 12;
/** Most clocks the top bar shows inline; the rest open in a popover. */
export const MAX_INLINE_CLOCKS = 4;
export const MAX_ZONE_LABEL = 40;
/** The zone used until the admin chooses (an empty list). */
export const FALLBACK_TIME_ZONE = "UTC";

/**
 * Clean a stored or submitted list: drop unknown zones and duplicates, trim labels, cap the
 * length, and keep exactly one default (the first entry when none or several are marked).
 * An empty result means "not chosen yet".
 */
export function normalizeTimeZones(raw: unknown): OrgTimeZone[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: OrgTimeZone[] = [];
  for (const item of raw) {
    const z = typeof item === "string" ? { id: item } : item && typeof item === "object" ? (item as Record<string, unknown>) : null;
    const id = typeof z?.id === "string" ? canonicalZone(z.id.trim()) : null;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const label = typeof z?.label === "string" ? z.label.trim().slice(0, MAX_ZONE_LABEL) : "";
    out.push({ id, label: label || null, clock: z?.clock === undefined ? true : z.clock === true, isDefault: z?.isDefault === true });
    if (out.length === MAX_ORG_TIME_ZONES) break;
  }
  const firstDefault = out.findIndex((z) => z.isDefault);
  return out.map((z, i) => ({ ...z, isDefault: i === (firstDefault === -1 ? 0 : firstDefault) }));
}

let byLowerCase: Map<string, string> | null = null;

/**
 * The listed spelling of a zone id ("utc" -> "UTC", "europe/london" -> "Europe/London"); null when
 * the zone is unknown. Aliases keep the id given: the runtime would otherwise turn "Asia/Kolkata"
 * into its legacy "Asia/Calcutta".
 */
export function canonicalZone(id: string): string | null {
  if (!id || !isValidTimeZone(id)) return null;
  byLowerCase ??= new Map(allTimeZoneIds().map((z) => [z.toLowerCase(), z]));
  const lower = id.toLowerCase();
  const listed = byLowerCase.get(lower);
  if (listed) return listed;
  try {
    const resolved = new Intl.DateTimeFormat("en-US", { timeZone: id }).resolvedOptions().timeZone;
    return resolved.toLowerCase() === lower ? resolved : id;
  } catch {
    return null;
  }
}

/** Problems with a submitted list, by message (empty = valid). Used by the settings schema. */
export function timeZoneListProblems(list: readonly { id: string; label?: string | null; isDefault?: boolean }[]): string[] {
  const problems: string[] = [];
  if (list.length === 0) problems.push("Add at least one time zone");
  if (list.length > MAX_ORG_TIME_ZONES) problems.push(`List at most ${MAX_ORG_TIME_ZONES} time zones`);
  const bad = list.filter((z) => !isValidTimeZone(z.id)).map((z) => z.id);
  if (bad.length) problems.push(`Unknown time zone: ${bad.join(", ")}`);
  if (new Set(list.map((z) => z.id)).size !== list.length) problems.push("Each time zone can be listed once");
  const defaults = list.filter((z) => z.isDefault).length;
  if (list.length && defaults !== 1) problems.push("Mark exactly one time zone as the company default");
  if (list.some((z) => (z.label ?? "").trim().length > MAX_ZONE_LABEL)) problems.push(`Keep labels to ${MAX_ZONE_LABEL} characters`);
  return problems;
}

/** The company default zone (UTC until zones are chosen). */
export function defaultZoneOf(list: readonly OrgTimeZone[]): string {
  return (list.find((z) => z.isDefault) ?? list[0])?.id ?? FALLBACK_TIME_ZONE;
}

/** The zones in the top-bar clock, in list order. */
export function clockZoneIds(list: readonly OrgTimeZone[]): string[] {
  return list.filter((z) => z.clock).map((z) => z.id);
}

/** "London office", else the city from the id ("America/New_York" -> "New York"). */
export function zoneDisplayName(zone: Pick<OrgTimeZone, "id" | "label">): string {
  return zone.label || cityOfZone(zone.id);
}

export function cityOfZone(id: string): string {
  return id.split("/").pop()?.replace(/_/g, " ") || id;
}

/** "UTC+05:30" / "UTC−04:00" / "UTC" at an instant (DST-aware). */
export function utcOffsetLabel(id: string, at: Date = new Date()): string {
  const m = zoneOffsetMinutes(id, at);
  if (m === 0) return "UTC";
  const sign = m > 0 ? "+" : "−";
  const abs = Math.abs(m);
  return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/** Every IANA zone the runtime knows, plus UTC (sorted as the runtime lists them). */
export function allTimeZoneIds(): string[] {
  const list = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return list.includes("UTC") ? list : ["UTC", ...list];
}

// ------------------------------------------------------------------ list edits (editor)

export function addZone(list: readonly OrgTimeZone[], id: string, label: string | null = null): OrgTimeZone[] {
  if (list.some((z) => z.id === id) || list.length >= MAX_ORG_TIME_ZONES || !isValidTimeZone(id)) return [...list];
  return [...list, { id, label, clock: clockZoneIds(list).length < MAX_INLINE_CLOCKS, isDefault: list.length === 0 }];
}

/** Remove a zone; when it was the default, the first remaining zone becomes the default. */
export function removeZone(list: readonly OrgTimeZone[], id: string): OrgTimeZone[] {
  const rest = list.filter((z) => z.id !== id);
  if (rest.length && !rest.some((z) => z.isDefault)) rest[0] = { ...rest[0]!, isDefault: true };
  return rest;
}

/** Move a zone by `delta` places (−1 up, +1 down), clamped to the list. */
export function moveZone(list: readonly OrgTimeZone[], id: string, delta: number): OrgTimeZone[] {
  const from = list.findIndex((z) => z.id === id);
  if (from === -1) return [...list];
  const to = Math.max(0, Math.min(list.length - 1, from + delta));
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

export function setDefaultZone(list: readonly OrgTimeZone[], id: string): OrgTimeZone[] {
  if (!list.some((z) => z.id === id)) return [...list];
  return list.map((z) => ({ ...z, isDefault: z.id === id }));
}

export function patchZone(list: readonly OrgTimeZone[], id: string, patch: Partial<Pick<OrgTimeZone, "label" | "clock">>): OrgTimeZone[] {
  return list.map((z) => (z.id === id ? { ...z, ...patch } : z));
}

/** Parse "Europe/London, Asia/Kolkata" (SETUP_TIME_ZONES): first = default. */
export function parseZoneList(value: string | undefined | null): { zones: string[]; invalid: string[] } {
  const parts = (value ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  const zones: string[] = [];
  const invalid: string[] = [];
  for (const p of parts) {
    const id = canonicalZone(p);
    if (!id) invalid.push(p);
    else if (!zones.includes(id)) zones.push(id);
  }
  return { zones, invalid };
}

/** The stored list for a set of zone ids: first = default, all on the clock up to the cap. */
export function zonesFromIds(ids: readonly string[]): OrgTimeZone[] {
  return normalizeTimeZones(ids.map((id, i) => ({ id, label: null, clock: i < MAX_INLINE_CLOCKS, isDefault: i === 0 })));
}
