// Issue #264: the time to try again a Codex usage-limit refusal states (src/limitReset.ts), examples.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import { calendarDateOf, clockTimeOf, codexRetryTimeIn, instantOfLocal, instantOn, NO_LIMIT_WAIT, ordinalSuffix, planLimitWait, type LocalRetryTime, type TimeZoneName, timeZoneOf } from "../src/limitReset.ts";

const zone = (name: string): TimeZoneName => {
  const z = timeZoneOf(name);
  assert.ok(Result.isSuccess(z));
  return z.success;
};
const UTC = zone("UTC");
const NY = zone("America/New_York");
const BERLIN = zone("Europe/Berlin");
const AUCKLAND = zone("Pacific/Auckland");

const TEXT_261 = "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at Nov 11th, 2026 10:03 AM.";
const TEXT_108 = "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at Nov 18th, 2026 6:03 PM.";

const fields = (at: LocalRetryTime | null) =>
  at === null ? null : { date: at.date === null ? null : { year: at.date.year, month: at.date.month, day: at.date.day }, hour: at.time.hour, minute: at.time.minute, zone: at.zone as string };

const instantOf = (text: string, z: TimeZoneName): string => {
  const at = codexRetryTimeIn(text, z);
  assert.ok(at !== null && at.date !== null, text);
  return new Date(instantOfLocal(at.date, at.time, at.zone)).toISOString();
};

test("the refusal of the run of #261 reads as 10:03 on 11 Nov 2026, in the zone given", () => {
  assert.deepEqual(fields(codexRetryTimeIn(TEXT_261, UTC)), { date: { year: 2026, month: 11, day: 11 }, hour: 10, minute: 3, zone: "UTC" });
  assert.equal(instantOf(TEXT_261, UTC), "2026-11-11T10:03:00.000Z");
});

test("the refusal of iou-notes #108 reads as 18:03 on 18 Nov 2026; in New York as 23:03 UTC", () => {
  assert.equal(instantOf(TEXT_108, UTC), "2026-11-18T18:03:00.000Z");
  assert.equal(instantOf(TEXT_108, NY), "2026-11-18T23:03:00.000Z");
});

test("the time alone is read with no date", () => {
  assert.deepEqual(fields(codexRetryTimeIn("You've hit your usage limit. Try again at 4:05 PM.", UTC)), { date: null, hour: 16, minute: 5, zone: "UTC" });
  assert.deepEqual(fields(codexRetryTimeIn("try again at 12:00 am", UTC)), { date: null, hour: 0, minute: 0, zone: "UTC" });
});

test("a wrong ordinal, a day the month lacks, an hour outside 1–12, or no phrase reads nothing", () => {
  for (const text of [
    "try again at Nov 11st, 2026 10:03 AM.",
    "try again at Feb 30th, 2026 10:03 AM.",
    "try again at Nov 31st, 2026 10:03 AM.",
    "try again at 13:00 PM.",
    "try again at 0:10 AM.",
    "try again at 10:60 AM.",
    "try again at 10:03 AMX",
    "Try again later.",
    "You've hit your usage limit.",
    "",
  ])
    assert.equal(codexRetryTimeIn(text, UTC), null, text);
});

test("of two phrases the last is read", () => {
  assert.equal(instantOf("try again at Nov 1st, 2026 1:00 PM … or try again at Nov 2nd, 2026 3:00 PM", UTC), "2026-11-02T15:00:00.000Z");
});

test("the ordinal of every day", () => {
  const expected = (d: number) => (d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th");
  for (let d = 1; d <= 31; d++) assert.equal(ordinalSuffix(d), expected(d), String(d));
});

test("a calendar date exists in its month, February 29 only in a leap year", () => {
  assert.ok(Result.isSuccess(calendarDateOf(2028, 2, 29)));
  for (const [y, m, d] of [[2026, 2, 29], [2026, 2, 30], [2026, 11, 31], [2026, 13, 1], [2026, 0, 1], [2026, 1, 0]] as const)
    assert.ok(Result.isFailure(calendarDateOf(y, m, d)), `${y}-${m}-${d}`);
});

// An ambiguous wall time is its earlier instant; a nonexistent one is read with the offset before the gap.
const edgeCases: ReadonlyArray<readonly [TimeZoneName, string, string, string]> = [
  [NY, "try again at Nov 1st, 2026 1:30 AM", "2026-11-01", "2026-11-01T05:30:00.000Z"],
  [NY, "try again at Mar 8th, 2026 2:30 AM", "2026-03-08", "2026-03-08T07:30:00.000Z"],
  [BERLIN, "try again at Oct 25th, 2026 2:30 AM", "2026-10-25", "2026-10-25T00:30:00.000Z"],
  [BERLIN, "try again at Mar 29th, 2026 2:30 AM", "2026-03-29", "2026-03-29T01:30:00.000Z"],
  [AUCKLAND, "try again at Apr 5th, 2026 2:30 AM", "2026-04-05", "2026-04-04T13:30:00.000Z"],
];

test("at the clocks' changes: the earlier of two instants, and the offset before a gap", () => {
  for (const [z, text, , iso] of edgeCases) assert.equal(instantOf(text, z), iso, `${z} ${text}`);
});

test("instantOn resolves the same edges as instantOfLocal", () => {
  for (const [z, text, , iso] of edgeCases) {
    const at = codexRetryTimeIn(text, z);
    assert.ok(at !== null);
    assert.equal(new Date(instantOn({ time: at.time, zone: z }, Date.parse(iso) + 6 * 3600_000, 0)).toISOString(), iso, `${z} ${text}`);
  }
});

// W4-R5-S1-1, P5-R1-6: years below 100, year 0 included, keep their year in every conversion. The instants are built with
// setUTCFullYear, never Date.UTC, which maps years 0 to 99 to 1900 to 1999.
const instantAt = (year: number, month: number, day: number, hour: number, minute: number): number => {
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  d.setUTCHours(hour, minute, 0, 0);
  return d.getTime();
};
test("year 0 is a leap year and year 100 is not", () => {
  assert.ok(Result.isSuccess(calendarDateOf(0, 2, 29)));
  assert.ok(Result.isFailure(calendarDateOf(100, 2, 29)));
});
test("a stated time in year 99 converts to an instant of year 99", () => {
  const read = codexRetryTimeIn("try again at Jan 1st, 0099 1:00 AM.", UTC);
  assert.ok(read !== null && read.date !== null);
  assert.equal(instantOfLocal(read.date, read.time, UTC), instantAt(99, 1, 1, 1, 0));
  assert.equal(new Date(instantOn({ time: read.time, zone: UTC }, instantAt(99, 6, 1, 0, 0), 0)).getUTCFullYear(), 99);
  const plan = planLimitWait({ kind: "localTime", at: read }, instantAt(2026, 11, 12, 0, 0), NO_LIMIT_WAIT);
  assert.deepEqual(plan.basis, { kind: "pastReset", namedMs: instantAt(99, 1, 1, 1, 0), assumedZone: UTC });
});
test("year 0 keeps its year in UTC and in Berlin, through the reader, instantOn and the planning", () => {
  const date = Result.getOrThrow(calendarDateOf(0, 7, 1));
  const one = Result.getOrThrow(clockTimeOf(1, 0, "am"));
  assert.equal(instantOfLocal(date, one, UTC), instantAt(0, 7, 1, 1, 0));
  const berlin = Result.getOrThrow(timeZoneOf("Europe/Berlin"));
  const offset = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Berlin", timeZoneName: "longOffset" }).formatToParts(instantAt(0, 7, 1, 0, 0)).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  // Berlin's local mean time then, +00:53:28, has seconds.
  const m = /GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?/u.exec(offset);
  const offsetMs = m === null ? 0 : (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 3600_000 + Number(m[3]) * 60_000 + Number(m[4] ?? "0") * 1000);
  assert.equal(instantOfLocal(date, one, berlin), instantAt(0, 7, 1, 1, 0) - offsetMs);
  const leap = codexRetryTimeIn("try again at Feb 29th, 0000 1:00 AM.", UTC);
  assert.ok(leap !== null && leap.date !== null);
  assert.equal(instantOfLocal(leap.date, leap.time, UTC), instantAt(0, 2, 29, 1, 0));
  assert.equal(new Date(instantOn({ time: one, zone: UTC }, instantAt(0, 6, 1, 0, 0), 0)).getUTCFullYear(), 0);
  const plan = planLimitWait({ kind: "localTime", at: { date, time: one, zone: UTC } }, instantAt(2026, 11, 12, 0, 0), NO_LIMIT_WAIT);
  assert.ok(plan.basis.kind === "pastReset" && new Date(plan.basis.namedMs).getUTCFullYear() === 0);
});
