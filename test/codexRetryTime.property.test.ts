// Issue #264: the time a Codex refusal states reads back as the instant it was written for, by property.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { Result } from "effect";
import { codexRetryTimeIn, instantOfLocal, timeZoneOf } from "../src/limitReset.ts";
import { codexRetryTextAt } from "./helpers.ts";

const ZONES = ["UTC", "America/New_York", "Europe/Berlin", "Asia/Kolkata", "Australia/Lord_Howe", "Pacific/Auckland"] as const;
const zoneOf = (name: string) => {
  const z = timeZoneOf(name);
  assert.ok(Result.isSuccess(z));
  return z.success;
};
const offsetAt = (ms: number, zone: string): number => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(ms);
  const f = (t: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === t)?.value ?? "0");
  return Date.UTC(f("year"), f("month") - 1, f("day"), f("hour"), f("minute"), f("second")) - Math.floor(ms / 1000) * 1000;
};
const HOUR = 3600_000;
const instant = fc.integer({ min: Date.parse("2020-01-01T00:00:00Z"), max: Date.parse("2100-01-01T00:00:00Z") });
const noPhrase = fc.string({ maxLength: 20 }).filter((t) => !/try again at/i.test(t));
const prefix = fc.oneof(fc.constant(""), noPhrase.map((t) => `${t} `)).filter((t) => !/try again at/i.test(t));
const suffix = fc.oneof(fc.constant(""), fc.tuple(fc.constantFrom(".", " ", ")"), noPhrase).map(([b, t]) => b + t)).filter((t) => !/try again at/i.test(t));

test("a time written in Codex's dated form reads back as its instant, to the minute, whatever stands around it", () => {
  fc.assert(
    fc.property(instant, fc.constantFrom(...ZONES), prefix, suffix, (ms, name, before, after) => {
      fc.pre(offsetAt(ms - HOUR, name) === offsetAt(ms + HOUR, name));
      const at = codexRetryTimeIn(before + codexRetryTextAt(ms, name) + after, zoneOf(name));
      assert.ok(at !== null && at.date !== null);
      assert.equal(instantOfLocal(at.date, at.time, at.zone), Math.floor(ms / 60_000) * 60_000);
    }),
    { numRuns: 300 },
  );
});

test("a text without the phrase reads nothing", () => {
  fc.assert(fc.property(noPhrase, fc.constantFrom(...ZONES), (text, name) => assert.equal(codexRetryTimeIn(text, zoneOf(name)), null)), { numRuns: 200 });
});
