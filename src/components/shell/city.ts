/**
 * The city a zone stands for in copy ("17:42 in New York"): the last part of the IANA id
 * ("America/New_York" -> "New York"). Server- and client-safe.
 */
export function cityOf(timeZone: string): string {
  return timeZone.split("/").pop()?.replace(/_/g, " ") || timeZone;
}
