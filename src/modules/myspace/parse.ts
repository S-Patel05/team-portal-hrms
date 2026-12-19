/**
 * Natural-language times for quick capture (ME-05): "tomorrow 3pm", "in 2 hours", "every Monday
 * 9am", "Fri at 10:30", "on 3 Dec", "tonight". Pure and CLIENT-SAFE: the command bar, the My space
 * forms and the extension endpoint all read times with this one function, in the person's own zone.
 * The result is always shown back as a chip the person confirms or changes, never saved silently.
 */
import { addDaysToDate, isoWeekday, localDate, localTime, todayIn, type HHmm, type IsoDate } from "@/platform/time";
import type { RepeatRule } from "./constants";
import { nextOccurrence, wallInstant } from "./time";

export interface ParsedWhen {
  date: IsoDate;
  time: HHmm;
  repeat: RepeatRule;
  /** The first time it happens. */
  at: Date;
  /**
   * True when the words named a time of day ("3pm", "noon"); false when one was assumed (9:00 AM,
   * a part of the day, or the next half hour when "today" or "tonight" has already passed it).
   */
  explicitTime: boolean;
  /** The words that were read as the time, as typed ("tomorrow 3pm"). */
  matched: string;
  /** The text without the time words: the title. */
  rest: string;
}

const WEEKDAYS: Record<string, number> = {
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
  sunday: 7, sun: 7,
};
const FULL_DAY = "monday|tuesday|wednesday|thursday|friday|saturday|sunday";
const ANY_DAY = "monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues|tue|wed|thurs|thur|thu|fri|sat|sun";
const SHORT_DAY = "mon|tues|tue|wed|thurs|thur|thu|fri|sat|sun";
const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const MONTH = "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec";
const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, "forty-five": 45, "forty five": 45,
};
const NUM = "\\d+(?:\\.\\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty[- ]five";

interface Span {
  start: number;
  end: number;
}

interface Found {
  repeat?: RepeatRule;
  repeatWeekday?: number;
  repeatMonthDay?: number;
  deltaMinutes?: number;
  deltaDays?: number;
  date?: IsoDate;
  weekday?: { day: number; next: boolean };
  time?: HHmm;
  partOfDay?: HHmm;
}

function num(word: string): number {
  const w = word.toLowerCase().trim();
  if (w.startsWith("half")) return 0.5;
  return NUMBER_WORDS[w] ?? Number(w);
}

function to24(hour: number, minute: number, meridiem: string | undefined): HHmm | null {
  let h = hour;
  if (minute > 59 || h > 24) return null;
  const m = meridiem?.toLowerCase().replace(/\./g, "");
  if (m === "am") {
    if (h < 1 || h > 12) return null;
    if (h === 12) h = 0;
  } else if (m === "pm") {
    if (h < 1 || h > 12) return null;
    if (h !== 12) h += 12;
  } else if (h === 24) {
    h = 0;
  }
  return `${String(h).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** "at 5" with no AM/PM: office hours win (1–6 → afternoon, 7–11 → morning, 12 → noon). */
function guessMeridiem(hour: number): string | undefined {
  if (hour >= 13 || hour === 0) return undefined;
  if (hour === 12) return "pm";
  return hour <= 6 ? "pm" : "am";
}

/** The next date (from `today`) that falls on ISO weekday `day`; today counts unless `strict`. */
function nextWeekday(today: IsoDate, day: number, strict: boolean): IsoDate {
  const diff = (day - isoWeekday(today) + 7) % 7;
  return addDaysToDate(today, diff === 0 && strict ? 7 : diff);
}

/** Day/month with no year: this year, or next year when it has passed. */
function dateFromDayMonth(today: IsoDate, day: number, month: number): IsoDate | null {
  if (day < 1 || day > 31) return null;
  let year = Number(today.slice(0, 4));
  const make = (y: number) => `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  let d = make(year);
  if (Number.isNaN(Date.parse(`${d}T00:00:00Z`)) || new Date(`${d}T00:00:00Z`).getUTCDate() !== day) return null;
  if (d < today) {
    year += 1;
    d = make(year);
  }
  return d;
}

/** The next date (today or later) on day `day` of a month; months without that day are skipped. */
function nextMonthDay(today: IsoDate, day: number): IsoDate | null {
  if (day < 1 || day > 31) return null;
  let [y, m] = today.split("-").map(Number) as [number, number];
  for (let i = 0; i < 13; i++) {
    const d = `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (new Date(`${d}T00:00:00Z`).getUTCDate() === day && d >= today) return d;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return null;
}

/** At least 30 minutes from `now`, on the next :00 or :30 of the person's own clock. */
function nextHalfHour(now: Date, tz: string): Date {
  const from = new Date(Math.floor(now.getTime() / 60_000) * 60_000 + 30 * 60_000);
  const [h, m] = localTime(from, tz).split(":").map(Number) as [number, number];
  const minutes = h * 60 + m;
  return new Date(from.getTime() + (Math.ceil(minutes / 30) * 30 - minutes) * 60_000);
}

/**
 * Read the time words in `text`. Returns null when there are none. `now` and `tz` decide what
 * "today", "tomorrow" and "3pm" mean (the person's own zone).
 */
export function parseWhen(text: string, now: Date, tz: string): ParsedWhen | null {
  if (!text || text.length > 500) return null;
  const spans: Span[] = [];
  const found: Found = {};
  const today = todayIn(tz, now);

  // Each rule: a pattern and what it means. Matched words are removed from the title.
  const take = (re: RegExp, on: (m: RegExpExecArray) => boolean) => {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
    let m: RegExpExecArray | null;
    while ((m = g.exec(text))) {
      const start = m.index;
      const end = m.index + m[0].length;
      if (spans.some((s) => start < s.end && end > s.start)) continue;
      if (on(m)) {
        spans.push({ start, end });
        return;
      }
    }
  };

  // Repeats
  take(new RegExp(`\\bevery\\s+(${ANY_DAY})s?\\b`, "i"), (m) => {
    found.repeat = "weekly";
    found.repeatWeekday = WEEKDAYS[m[1]!.toLowerCase()];
    return true;
  });
  if (!found.repeat)
    take(/\b(?:every\s+(?:week\s?day|weekday)s?|on\s+weekdays|weekdays)\b/i, () => {
      found.repeat = "weekdays";
      return true;
    });
  if (!found.repeat)
    take(/\bevery\s+month(?:\s+on\s+the\s+(\d{1,2})(?:st|nd|rd|th)?)?\b|\bmonthly\b/i, (m) => {
      found.repeat = "monthly";
      if (m[1]) found.repeatMonthDay = Number(m[1]);
      return true;
    });
  if (!found.repeat)
    take(/\b(?:every\s+week|weekly)\b/i, () => {
      found.repeat = "weekly";
      return true;
    });
  if (!found.repeat)
    take(/\b(?:every\s+(?:day|morning|evening|night)|each\s+day|daily)\b/i, (m) => {
      found.repeat = "daily";
      const word = m[0].toLowerCase();
      if (word.includes("morning")) found.partOfDay = "09:00";
      if (word.includes("evening")) found.partOfDay = "18:00";
      if (word.includes("night")) found.partOfDay = "20:00";
      return true;
    });

  // Relative: "in 2 hours", "in half an hour", "in 3 days"
  take(new RegExp(`\\bin\\s+(half\\s+an?|${NUM})\\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w)\\b`, "i"), (m) => {
    const n = num(m[1]!);
    if (!Number.isFinite(n) || n <= 0) return false;
    const unit = m[2]!.toLowerCase();
    if (/^(minutes?|mins?|m)$/.test(unit)) found.deltaMinutes = Math.round(n);
    else if (/^(hours?|hrs?|h)$/.test(unit)) found.deltaMinutes = Math.round(n * 60);
    else if (/^(days?|d)$/.test(unit)) found.deltaDays = Math.round(n);
    else found.deltaDays = Math.round(n * 7);
    return found.deltaMinutes === undefined || found.deltaMinutes > 0;
  });
  if (found.deltaMinutes === undefined && found.deltaDays === undefined)
    take(/\bin\s+half\s+an\s+hour\b/i, () => {
      found.deltaMinutes = 30;
      return true;
    });

  // Days
  take(/\b(?:the\s+)?day\s+after\s+tomorrow\b/i, () => {
    found.date = addDaysToDate(today, 2);
    return true;
  });
  take(/\b(today|tonight|tomorrow|tmrw|tmr)\b/i, (m) => {
    if (found.date) return false;
    const w = m[1]!.toLowerCase();
    found.date = w === "today" || w === "tonight" ? today : addDaysToDate(today, 1);
    if (w === "tonight") found.partOfDay = "20:00";
    return true;
  });
  take(/\bnext\s+week\b/i, () => {
    if (found.date) return false;
    found.date = nextWeekday(today, 1, true);
    return true;
  });
  // Full day names alone; short names after "on", "next" or "this", or right before a time
  // ("Sat 9am", "fri at 10:30"), since "sun" and "sat" are also words.
  take(
    new RegExp(
      `\\b(?:(next|this|on)\\s+)?(${FULL_DAY})\\b|\\b(next|this|on)\\s+(${SHORT_DAY})\\b|\\b(${SHORT_DAY})\\b(?=\\s+(?:at\\s+|@\\s*)?\\d{1,2}(?:(?::\\d{2})?\\s*[ap]\\.?m\\b|:\\d{2}))`,
      "i",
    ),
    (m) => {
      if (found.date || found.repeat === "weekly") return false;
      const prefix = (m[1] ?? m[3])?.toLowerCase();
      const name = (m[2] ?? m[4] ?? m[5])!.toLowerCase();
      found.weekday = { day: WEEKDAYS[name]!, next: prefix === "next" };
      return true;
    },
  );
  take(new RegExp(`\\b(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH})\\b`, "i"), (m) => {
    if (found.date || found.weekday) return false;
    const d = dateFromDayMonth(today, Number(m[1]), MONTHS[m[2]!.toLowerCase()]!);
    if (!d) return false;
    found.date = d;
    return true;
  });
  take(new RegExp(`\\b(?:on\\s+)?(${MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)`, "i"), (m) => {
    if (found.date || found.weekday) return false;
    const d = dateFromDayMonth(today, Number(m[2]), MONTHS[m[1]!.toLowerCase()]!);
    if (!d) return false;
    found.date = d;
    return true;
  });
  take(/\b(?:on\s+)?(\d{4})-(\d{2})-(\d{2})\b/, (m) => {
    if (found.date || found.weekday) return false;
    const d = `${m[1]}-${m[2]}-${m[3]}`;
    if (Number.isNaN(Date.parse(`${d}T00:00:00Z`))) return false;
    found.date = d;
    return true;
  });
  take(/\bon\s+the\s+(\d{1,2})(?:st|nd|rd|th)\b/i, (m) => {
    if (found.date || found.weekday || found.repeat === "monthly") return false;
    found.date = nextMonthDay(today, Number(m[1])) ?? undefined;
    return Boolean(found.date);
  });

  // Times of day
  take(/(?:\b(?:at|by)\s+|@\s*|\b)(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/i, (m) => {
    const t = to24(Number(m[1]), m[2] ? Number(m[2]) : 0, m[3]);
    if (!t) return false;
    found.time = t;
    return true;
  });
  if (!found.time)
    take(/\b(noon|midday|midnight)\b/i, (m) => {
      found.time = m[1]!.toLowerCase() === "midnight" ? "00:00" : "12:00";
      return true;
    });
  if (!found.time)
    take(/(?:\b(?:at|by)\s+|@\s*)(\d{1,2})(?::(\d{2}))?\b(?!\s*(?:%|minutes?|mins?|hours?|hrs?|days?|weeks?))/i, (m) => {
      const hour = Number(m[1]);
      const t = to24(hour, m[2] ? Number(m[2]) : 0, m[2] && hour >= 13 ? undefined : guessMeridiem(hour));
      if (!t) return false;
      found.time = t;
      return true;
    });
  if (!found.time)
    take(/\b([01]?\d|2[0-3]):([0-5]\d)\b/, (m) => {
      found.time = `${m[1]!.padStart(2, "0")}:${m[2]}`;
      return true;
    });
  if (!found.time)
    take(/\b(?:in\s+the\s+|this\s+)?(morning|afternoon|evening)\b/i, (m) => {
      const w = m[1]!.toLowerCase();
      found.partOfDay = w === "morning" ? "09:00" : w === "afternoon" ? "14:00" : "18:00";
      return true;
    });

  if (spans.length === 0) return null;

  const explicitTime = Boolean(found.time);
  let time: HHmm = found.time ?? found.partOfDay ?? "09:00";
  let date: IsoDate;
  let repeat: RepeatRule = found.repeat ?? "none";
  let at: Date;

  if (found.deltaMinutes !== undefined) {
    at = new Date(Math.round((now.getTime() + found.deltaMinutes * 60_000) / 60_000) * 60_000);
    date = localDate(at, tz);
    time = localTime(at, tz);
    repeat = "none";
  } else {
    if (found.deltaDays !== undefined) date = addDaysToDate(today, found.deltaDays);
    else if (found.date) date = found.date;
    else if (found.weekday) {
      date = nextWeekday(today, found.weekday.day, found.weekday.next);
      if (!found.weekday.next && date === today && wallInstant(date, time, tz).getTime() <= now.getTime()) date = addDaysToDate(today, 7);
    } else if (repeat === "weekly" && found.repeatWeekday) date = nextWeekday(today, found.repeatWeekday, false);
    else if (repeat === "monthly" && found.repeatMonthDay) date = nextMonthDay(today, found.repeatMonthDay) ?? today;
    else date = today;

    // A time with no day (or a repeat): the next time it comes round.
    const noDay = found.deltaDays === undefined && !found.date && !found.weekday;
    if (repeat === "none") {
      at = wallInstant(date, time, tz);
      if (noDay && at.getTime() <= now.getTime()) {
        date = addDaysToDate(date, 1);
        at = wallInstant(date, time, tz);
      } else if (!explicitTime && date === today && at.getTime() <= now.getTime()) {
        // "Today" or "tonight" with no time, after the assumed time: the next half hour, not a
        // time that has already gone ("tonight call mom" at 9:30 PM is 10:00 PM).
        at = nextHalfHour(now, tz);
        date = localDate(at, tz);
        time = localTime(at, tz);
      }
    } else {
      const first = nextOccurrence({ anchorDate: date, localTime: time, repeat, timezone: tz }, now);
      at = first ?? wallInstant(date, time, tz);
      date = localDate(at, tz);
    }
  }

  // The title: the text without the time words and the joining words left behind.
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  let rest = "";
  let cursor = 0;
  for (const s of sorted) {
    rest += `${text.slice(cursor, s.start)} `;
    cursor = s.end;
  }
  rest += text.slice(cursor);
  rest = rest
    .replace(/\s+/g, " ")
    .replace(/^\s*remind\s+me\s+(?:to|about|of)?\s*/i, "")
    .replace(/(?:\s+(?:at|on|by|from|for|in|the|,))+\s*$/i, "")
    .replace(/^\s*(?:(?:at|on|by|to|,)\s+)+/i, "")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/[,;:\s]+$/, "")
    .trim();
  if (rest) rest = rest[0]!.toUpperCase() + rest.slice(1);
  const matched = sorted.map((s) => text.slice(s.start, s.end).trim()).join(" ");

  return { date, time, repeat, at, explicitTime, matched, rest };
}
