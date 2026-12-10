// The reset of a Claude Code usage limit (issue #170): the time of day an error result's text names, resolved to an
// instant, and how long each refusal waits. Pure: no I/O, no Effect services. It imports nothing from src/retry.ts or
// src/claude.ts, so that src/transport.ts and src/errors.ts can import it.
import { type Brand, Result } from "effect";

/** A time zone Intl accepts: "UTC" or an IANA name, built by timeZoneOf alone. */
export type TimeZoneName = Brand.Branded<string, "TimeZoneName">;
/** Why a text is not a time zone: Intl does not know it. */
export type UnknownTimeZone = Readonly<{ _tag: "UnknownTimeZone"; text: string }>;

/**
 * The zone a text names, if Intl knows it. Intl.DateTimeFormat throws a RangeError for an unknown zone; this is the one
 * place that catches it, so nothing else throws.
 */
export const timeZoneOf = (text: string): Result.Result<TimeZoneName, UnknownTimeZone> =>
  text.trim() === ""
    ? Result.fail({ _tag: "UnknownTimeZone", text })
    : Result.try({
        try: (): TimeZoneName => {
          new Intl.DateTimeFormat("en-US", { timeZone: text });
          return text as TimeZoneName;
        },
        catch: (): UnknownTimeZone => ({ _tag: "UnknownTimeZone", text }),
      });

/** A wall-clock time on the 24-hour clock: hour 0–23, minute 0–59, built by clockTimeOf alone. */
export type ClockTime = Brand.Branded<Readonly<{ hour: number; minute: number }>, "ClockTime">;
/** Why a 12-hour time is not a time: an hour outside 1–12 or a minute outside 0–59. */
export type InvalidClockTime = Readonly<{ _tag: "InvalidClockTime"; hour12: number; minute: number }>;
export type Meridiem = "am" | "pm";

/** A 12-hour time on the 24-hour clock: 12am is hour 0, 12pm hour 12. */
export const clockTimeOf = (hour12: number, minute: number, meridiem: Meridiem): Result.Result<ClockTime, InvalidClockTime> =>
  Number.isInteger(hour12) && hour12 >= 1 && hour12 <= 12 && Number.isInteger(minute) && minute >= 0 && minute <= 59
    ? Result.succeed({ hour: (hour12 % 12) + (meridiem === "pm" ? 12 : 0), minute } as ClockTime)
    : Result.fail({ _tag: "InvalidClockTime", hour12, minute });

/** A time of day in a zone, as an error result's text names it. */
export type TimeOfDay = Readonly<{ time: ClockTime; zone: TimeZoneName }>;

/** A calendar date whose day exists in its month (issue #264), built by calendarDateOf alone. */
export type CalendarDate = Brand.Branded<Readonly<{ year: number; month: number; day: number }>, "CalendarDate">;
/** Why a year, month and day are not a date: a month outside 1–12 or a day the month lacks (Feb 30, Nov 31). */
export type InvalidCalendarDate = Readonly<{ _tag: "InvalidCalendarDate"; year: number; month: number; day: number }>;

/**
 * The instant a UTC date and time name, its year kept as given (W4-R5-S1-1): Date.UTC maps years 0 to 99 to 1900 to
 * 1999, so the year is set with setUTCFullYear. A month, day or hour out of its range carries over, as Date.UTC does.
 */
const utcOf = (year: number, month: number, day: number, hour: number, minute: number, second: number): number => {
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  d.setUTCHours(hour, minute, second, 0);
  return d.getTime();
};

/** The date a year, month (1–12) and day name, where that day exists. */
export const calendarDateOf = (year: number, month: number, day: number): Result.Result<CalendarDate, InvalidCalendarDate> =>
  Number.isInteger(year) && Number.isInteger(month) && Number.isInteger(day) && month >= 1 && month <= 12 && day >= 1 && day <= new Date(utcOf(year, month + 1, 0, 0, 0, 0)).getUTCDate()
    ? Result.succeed({ year, month, day } as CalendarDate)
    : Result.fail({ _tag: "InvalidCalendarDate", year, month, day });

/**
 * A time to try again that a refusal stated with no time zone (issue #264): Codex writes its local time, a date and a
 * time, or the time alone (`date` null) where the reset falls on its local today. `zone` is the zone Interloq assumed.
 */
export type LocalRetryTime = Readonly<{ date: CalendarDate | null; time: ClockTime; zone: TimeZoneName }>;

/**
 * The reset of a usage limit as far as Interloq knows it: an instant a rate-limit event stated, a time of day read from
 * the error result's text, a time a refusal stated without a zone and read in the zone Interloq assumed (issue #264),
 * or none usable.
 */
export type LimitReset =
  | Readonly<{ kind: "instant"; atMs: number }>
  | Readonly<{ kind: "timeOfDay"; at: TimeOfDay }>
  | Readonly<{ kind: "localTime"; at: LocalRetryTime }>
  | Readonly<{ kind: "unknown" }>;
/**
 * A refusal for a limit, the same for every agent (issue #251): its reset and its kind of limit (`limit_type` in the
 * records, null where the agent named none). Each adapter maps its own evidence into it; the wait knows no agent by it.
 */
export type LimitRefusal = Readonly<{ kind: "limited"; reset: LimitReset; limitType: string | null }>;

/**
 * The one form of a reset in an error result's text that Interloq reads, the form seen on 15 Oct 2026:
 * `resets <h>:<mm>am|pm (<zone>)`, the meridiem in any case. It is read only where it ends the text (trailing
 * whitespace and one final period allowed), no digit stands before it and the text has no date word
 * (`DATE_WORD_PATTERN`), so that nothing that may name a day is discarded. The zone may carry digits (`Etc/GMT+5`),
 * since timeZoneOf validates it as a zone. Any other text falls to the 5-minute retry of a limit with no known end.
 */
export const RESET_TEXT_PATTERN = /\bresets (\d{1,2}):(\d{2})(am|pm) \(([^()\s]+)\)\s*\.?\s*$/i;

/**
 * A word that may name a day: a month's name or abbreviation other than "may", which is an ordinary English word (a
 * date with May carries a day number, which the digit rule refuses), a weekday's, and today, tomorrow, yesterday.
 */
export const DATE_WORD_PATTERN =
  /\b(?:jan|january|feb|february|mar|march|apr|april|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december|mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday|sun|sunday|today|tomorrow|yesterday)\b/i;

/** The time of day and zone an error result's text names as its reset, or null for any other text. */
export const timeOfDayIn = (text: string): TimeOfDay | null => {
  const m = RESET_TEXT_PATTERN.exec(text);
  if (m === null || m[1] === undefined || m[2] === undefined || m[3] === undefined || m[4] === undefined) return null;
  if (/\d/.test(text.slice(0, m.index)) || DATE_WORD_PATTERN.test(text)) return null;
  const time = clockTimeOf(Number(m[1]), Number(m[2]), m[3].toLowerCase() as Meridiem);
  const zone = timeZoneOf(m[4]);
  return Result.isSuccess(time) && Result.isSuccess(zone) ? { time: time.success, zone: zone.success } : null;
};

/**
 * The form of the time to try again a Codex usage-limit refusal states (issue #264), read from the Codex CLI 0.155.1
 * binary's format strings (`" or try again at "`, `"%b %-d"` with the day's ordinal, `", %Y %-I:%M %p"`): the dated form
 * `try again at Nov 11th, 2026 10:03 AM`, or the time alone `try again at 4:05 PM`, in any case.
 */
export const CODEX_RETRY_PATTERN =
  /\btry again at (?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec) (\d{1,2})(st|nd|rd|th), (\d{4}) )?(\d{1,2}):(\d{2}) (am|pm)(?=[.\s)]|$)/gi;

/** The English ordinal suffix of a day of the month: 1st 2nd 3rd 4th … 11th 12th 13th … 21st 22nd 23rd … 31st. */
export const ordinalSuffix = (day: number): "st" | "nd" | "rd" | "th" => {
  if (day % 100 >= 11 && day % 100 <= 13) return "th";
  switch (day % 10) {
    case 1:
      return "st";
    case 2:
      return "nd";
    case 3:
      return "rd";
    default:
      return "th";
  }
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] as const;

/** The time to try again the last such phrase of a text states, read in `zone`, or null where none is read. */
export const codexRetryTimeIn = (text: string, zone: TimeZoneName): LocalRetryTime | null => {
  const m = [...text.matchAll(CODEX_RETRY_PATTERN)].at(-1);
  if (m === undefined || m[5] === undefined || m[6] === undefined || m[7] === undefined) return null;
  const time = clockTimeOf(Number(m[5]), Number(m[6]), m[7].toLowerCase() as Meridiem);
  if (Result.isFailure(time)) return null;
  if (m[1] === undefined || m[2] === undefined || m[3] === undefined || m[4] === undefined) return { date: null, time: time.success, zone };
  const day = Number(m[2]);
  if (m[3].toLowerCase() !== ordinalSuffix(day)) return null;
  const date = calendarDateOf(Number(m[4]), MONTHS.indexOf(m[1].toLowerCase() as (typeof MONTHS)[number]) + 1, day);
  return Result.isSuccess(date) ? { date: date.success, time: time.success, zone } : null;
};

/** A formatter of a zone's wall-clock fields on the 24-hour clock, with the era, so a year before 1 reads back (P5-R1-6). */
const wallFormat = (zone: TimeZoneName): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", era: "short", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });

/** The wall-clock time of an instant in a formatter's zone, as the instant that wall time names in UTC, to the second. */
const wallAsUtc = (format: Intl.DateTimeFormat, ms: number): number => {
  const parts = format.formatToParts(ms);
  const field = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((p) => p.type === type)?.value ?? "0");
  // Intl writes the astronomical year 1 − y as year y of the BC era.
  const bc = parts.find((p) => p.type === "era")?.value === "BC";
  return utcOf(bc ? 1 - field("year") : field("year"), field("month"), field("day"), field("hour"), field("minute"), field("second"));
};

const HOUR_MS = 3600_000;
/** Every offset from −12 to +14 hours, and the change beside it, lies within this many hours of a wall time taken as UTC. */
const OFFSET_SAMPLE_HOURS = 27;

/**
 * The instant at which a zone's clocks show a wall time, given as the instant that wall time names in UTC (issue #264).
 * The zone's offset is sampled at every whole hour within 27 hours of it; each offset gives a candidate, and of those
 * whose wall time is the one wanted the earliest is taken, so a time that occurs twice is its earlier instant. Where
 * none is (a time the clocks skip), the candidate of the smallest offset, the one in force before the clocks went
 * forward, is taken, which lands within the hour after the gap's start.
 */
const wallToInstant = (wallMs: number, zone: TimeZoneName): number => {
  const format = wallFormat(zone);
  const second = (ms: number): number => ms - (((ms % 1000) + 1000) % 1000);
  const offsets = [...new Set(Array.from({ length: 2 * OFFSET_SAMPLE_HOURS + 1 }, (_, i) => {
    const at = wallMs + (i - OFFSET_SAMPLE_HOURS) * HOUR_MS;
    return wallAsUtc(format, at) - second(at);
  }))];
  const valid = offsets.map((o) => wallMs - o).filter((c) => wallAsUtc(format, c) === second(wallMs));
  return valid.length > 0 ? Math.min(...valid) : wallMs - Math.min(...offsets);
};

/**
 * The instant of a time of day on the calendar day, in its zone, that contains `dayOfMs`, or on the day after, through
 * wallToInstant (issue #264): a time that occurs twice is its earlier instant, one the clocks skip is read with the
 * offset before the gap.
 */
export const instantOn = (at: TimeOfDay, dayOfMs: number, dayOffset: 0 | 1): number => {
  const day = new Date(wallAsUtc(wallFormat(at.zone), dayOfMs));
  return wallToInstant(utcOf(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate() + dayOffset, at.time.hour, at.time.minute, 0), at.zone);
};

/** The instant of a date and a time of day in a zone (issue #264): an ambiguous time its earlier instant, a nonexistent one with the offset before the gap. */
export const instantOfLocal = (date: CalendarDate, time: ClockTime, zone: TimeZoneName): number =>
  wallToInstant(utcOf(date.year, date.month, date.day, time.hour, time.minute, 0), zone);

/**
 * The margin added to a usage limit's stated reset (issue #68): the wait lasts until the reset plus this, and never less
 * than this, so that a reset stated in the past or a clock behind the server's cannot make the program call again at
 * once. Neither a threshold nor a setting.
 */
export const USAGE_LIMIT_MARGIN_SECONDS = 60;

/**
 * The wait before another try at a usage limit with no known end (issue #170, requirement Q2): a constant, not a
 * setting.
 */
export const USAGE_LIMIT_RETRY_SECONDS = 300;

/** The limit type of a Codex turn refused with 429 Too Many Requests (issue #233), in `limit_type` of usage.jsonl. */
export const CODEX_RATE_LIMIT_TYPE = "codex_too_many_requests";
/** Issue #251: the limit type of a Codex model at capacity ("Selected model is at capacity. Please try a different model.") or overloaded. */
export const CODEX_CAPACITY_TYPE = "codex_model_at_capacity";
/** Issue #251: the limit type of a Codex usage limit ("You've hit your usage limit. … Try again later."). */
export const CODEX_USAGE_LIMIT_TYPE = "codex_usage_limit";
/** Issue #251: the limit type of a Codex quota ("Quota exceeded. Check your plan and billing details.", "exceeded your current quota"). */
export const CODEX_QUOTA_TYPE = "codex_quota";

/**
 * What a usage limit's wait rests on: a stated reset (from a rate-limit event or the error result's text); a time of
 * day the text named that was already past at the refusal, tried again one minute after it (requirement Q4); or no
 * usable reset, tried again every 5 minutes (requirement Q2), `attempt` counting the consecutive tries from 1.
 */
export type LimitWaitBasis =
  | Readonly<{ kind: "reset"; assumedZone: TimeZoneName | null }>
  | Readonly<{ kind: "pastReset"; namedMs: number; assumedZone: TimeZoneName | null }>
  | Readonly<{ kind: "noKnownEnd"; attempt: number; passed: PassedTime | null }>;

/**
 * Issue #264 (W2-R1-2): why a wait with no known end has none where a time was read: the instant of a stated time
 * already past and the zone it was read in. Null where no time was read from the refusal.
 */
export type PassedTime = Readonly<{ namedMs: number; assumedZone: TimeZoneName | null }>;

/** What the waits of one call so far carry to the next refusal: a past reset tried once, the tries with no known end. */
export type LimitWaitState = Readonly<{ pastTried: boolean; unknownAttempts: number }>;
export const NO_LIMIT_WAIT: LimitWaitState = { pastTried: false, unknownAttempts: 0 };

/** One refusal's wait: its basis, its end, and the state the next refusal of the same call starts from. */
export type LimitWaitPlan = Readonly<{ basis: LimitWaitBasis; untilMs: number; next: LimitWaitState }>;

const MARGIN_MS = USAGE_LIMIT_MARGIN_SECONDS * 1000;
const RESET: LimitWaitBasis = { kind: "reset", assumedZone: null };

/**
 * How long a refusal for a usage limit waits (issues #68 and #170). An instant is waited for plus the margin, and a past
 * instant for the margin alone. A time of day is that day's when it is not earlier than the refusal (requirement Q1);
 * an earlier one is tried once a minute after the refusal, and if the next refusal names a time still earlier than it,
 * that time is waited for on the next day (Q4). No usable reset is tried every 5 minutes with no limit (Q2).
 */
export const planLimitWait = (reset: LimitReset, refusedAtMs: number, state: LimitWaitState): LimitWaitPlan => {
  switch (reset.kind) {
    case "instant":
      return { basis: RESET, untilMs: Math.max(reset.atMs, refusedAtMs) + MARGIN_MS, next: NO_LIMIT_WAIT };
    case "timeOfDay": {
      const today = instantOn(reset.at, refusedAtMs, 0);
      if (today >= refusedAtMs) return { basis: RESET, untilMs: today + MARGIN_MS, next: NO_LIMIT_WAIT };
      if (!state.pastTried) return { basis: { kind: "pastReset", namedMs: today, assumedZone: null }, untilMs: refusedAtMs + MARGIN_MS, next: { pastTried: true, unknownAttempts: 0 } };
      return { basis: RESET, untilMs: instantOn(reset.at, refusedAtMs, 1) + MARGIN_MS, next: NO_LIMIT_WAIT };
    }
    case "localTime": {
      const zone = reset.at.zone;
      if (reset.at.date === null) {
        const plan = planLimitWait({ kind: "timeOfDay", at: { time: reset.at.time, zone } }, refusedAtMs, state);
        return plan.basis.kind === "noKnownEnd" ? plan : { ...plan, basis: { ...plan.basis, assumedZone: zone } };
      }
      const named = instantOfLocal(reset.at.date, reset.at.time, zone);
      if (named >= refusedAtMs) return { basis: { kind: "reset", assumedZone: zone }, untilMs: named + MARGIN_MS, next: NO_LIMIT_WAIT };
      if (!state.pastTried) return { basis: { kind: "pastReset", namedMs: named, assumedZone: zone }, untilMs: refusedAtMs + MARGIN_MS, next: { pastTried: true, unknownAttempts: 0 } };
      // A dated time has no next day to move to: while refusals keep naming a time already past, it is tried every 5
      // minutes, the basis keeping the time it named and the zone it was read in (W2-R1-2).
      const attempt = state.unknownAttempts + 1;
      return { basis: { kind: "noKnownEnd", attempt, passed: { namedMs: named, assumedZone: zone } }, untilMs: refusedAtMs + USAGE_LIMIT_RETRY_SECONDS * 1000, next: { pastTried: true, unknownAttempts: attempt } };
    }
    case "unknown": {
      const attempt = state.unknownAttempts + 1;
      return { basis: { kind: "noKnownEnd", attempt, passed: null }, untilMs: refusedAtMs + USAGE_LIMIT_RETRY_SECONDS * 1000, next: { pastTried: false, unknownAttempts: attempt } };
    }
  }
};

/**
 * Issue #264: a refusal's link as a whole value: the text itself where it is an absolute https address and nothing
 * else (its parsed `href` equal to the text), null otherwise, so a text with anything around the address is refused.
 */
export const httpsUrlOf = (text: string): string | null => {
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  return url.protocol === "https:" && url.hostname !== "" && url.href === text ? text : null;
};

/**
 * Issue #264: the first https address a refusal's message names, up to whitespace, a trailing period, comma or closing
 * parenthesis removed, and kept only where httpsUrlOf accepts it whole.
 */
export const refusalUrlOf = (message: string): string | null => {
  const candidate = /https:\/\/\S+/.exec(message)?.[0];
  return candidate === undefined ? null : httpsUrlOf(candidate.replace(/[.,)]+$/, ""));
};
