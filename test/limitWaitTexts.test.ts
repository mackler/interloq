// Issue #251: a Codex wait's lines name the agent and its limit, never Claude Code's wording; Claude Code's texts are
// unchanged.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { Result } from "effect";
import { CODEX_CAPACITY_TYPE, CODEX_QUOTA_TYPE, CODEX_RATE_LIMIT_TYPE, CODEX_USAGE_LIMIT_TYPE, type LimitWaitBasis, type TimeZoneName } from "../src/limitReset.ts";
import { roleAndAgent, roleName, theRoleAndAgent } from "../src/agents.ts";
/** Issue #280: a Claude Code line with the agent swapped for Codex, its role and its agent. */
const swapped = (line: string): string => line.replaceAll(roleAndAgent("claude"), roleAndAgent("codex")).replaceAll(theRoleAndAgent("claude"), theRoleAndAgent("codex"));
import * as prompts from "../src/prompts.ts";
import { decodeServer } from "../src/protocol.ts";
import { emptyRun, foldEvent, statusText } from "../web/src/state.ts";

const UNTIL = Date.UTC(2026, 10, 3, 20, 14);
const BASES: readonly LimitWaitBasis[] = [{ kind: "reset", assumedZone: null }, { kind: "pastReset", namedMs: UNTIL - 60_000, assumedZone: null }, { kind: "noKnownEnd", attempt: 2, passed: null }];
const CODEX_TYPES = [CODEX_RATE_LIMIT_TYPE, CODEX_CAPACITY_TYPE, CODEX_USAGE_LIMIT_TYPE, CODEX_QUOTA_TYPE];

test("a Codex limit's names: capacity, usage limit and quota", () => {
  assert.equal(prompts.limitName(CODEX_CAPACITY_TYPE), "capacity limit (the model is at capacity)");
  assert.equal(prompts.limitName(CODEX_USAGE_LIMIT_TYPE), "usage limit");
  assert.equal(prompts.limitName(CODEX_QUOTA_TYPE), "quota");
});

test("every Codex wait line names Codex and the limit, and none names Claude", () => {
  for (const limitType of CODEX_TYPES) {
    const name = prompts.limitName(limitType);
    const lines = [
      ...BASES.map((b) => prompts.usageLimitWaitLine("codex", limitType, b, UNTIL, "M")),
      prompts.usageLimitTryingAgainLine("codex", limitType),
      prompts.usageLimitLiftedLine("codex", limitType, 600_000),
      prompts.waitEndedLine({ kind: "usageLimit", agent: "codex", limitType }),
    ];
    for (const line of lines) {
      assert.ok(line.includes("Codex"), line);
      assert.ok(line.includes(name), `${line} does not name ${name}`);
      assert.ok(!line.includes("Claude"), line);
    }
    for (const b of BASES) assert.ok(prompts.usageLimitActivity(limitType, b, UNTIL).includes(name));
  }
});

test("the page's activity line for a Codex wait begins with the reviewer and names its limit (role names)", () => {
  for (const limitType of CODEX_TYPES) {
    const run = foldEvent(emptyRun(1), { time: "2026-11-03T19:13:00.000Z", event: { _tag: "Notified", event: { _tag: "UsageLimitWaiting", agent: "codex", purpose: "review", limitType, basis: { kind: "noKnownEnd", attempt: 1, passed: null }, fromMs: UNTIL - 300_000, untilMs: UNTIL, wait: 1, refusalUrl: null, refusals: 1, firstRefusalMs: null, latestRefusalMs: null } } });
    const text = statusText(run.dashboard.status);
    assert.ok(text.startsWith(roleName("codex")), text);
    assert.ok(text.includes(prompts.limitName(limitType)), text);
  }
});

test("the refusal line names its agent and the message (role names)", () => {
  assert.equal(prompts.limitRefusalLine("codex", "M"), `${roleAndAgent("codex")} refused the request: M`);
  assert.equal(prompts.limitRefusalLine("claude", "M"), `${roleAndAgent("claude")} refused the request: M`);
});

test("Claude Code's wait lines name the implementer (role names)", () => {
  assert.equal(prompts.usageLimitTryingAgainLine("claude", "five_hour"), `${roleAndAgent("claude")}: trying again after the wait for the usage limit`);
  assert.equal(prompts.usageLimitLiftedLine("claude", "five_hour", 9_060_000), `${roleAndAgent("claude")}: the usage limit has lifted after 2:31:00; continuing`);
  assert.equal(prompts.usageLimitLiftedLine("claude", null, 9_060_000), `${roleAndAgent("claude")}: the usage limit has lifted after 2:31:00; continuing`);
  assert.equal(prompts.waitEndedLine({ kind: "usageLimit", agent: "claude", limitType: "seven_day" }), `You ended the wait for the usage limit of ${theRoleAndAgent("claude")}; Interloq is trying the request again now`);
});

test("property: a Codex line is Claude Code's with the agent's name replaced, for every limit type and message (role names)", () => {
  const types = fc.constantFrom<string | null>(null, "five_hour", "seven_day", "overage", ...CODEX_TYPES);
  fc.assert(
    fc.property(types, fc.string().filter((m) => !m.includes("Claude Code") && !m.includes("Codex")), fc.nat({ max: 10_000_000 }), (limitType, message, waitedMs) => {
      const same = (claude: string, codex: string) => assert.equal(swapped(claude), codex);
      // A Claude Code limit is never of a Codex type, so only the type's name in a Codex line differs from the noun
      // "usage limit" Claude Code's lines keep; both are given the same type here, as the seam test does.
      same(prompts.limitRefusalLine("claude", message), prompts.limitRefusalLine("codex", message));
      for (const b of [...BASES, { kind: "reset" as const, assumedZone: "UTC" as TimeZoneName }]) same(prompts.usageLimitWaitLine("claude", limitType, b, UNTIL, message), prompts.usageLimitWaitLine("codex", limitType, b, UNTIL, message));
      same(prompts.usageLimitTryingAgainLine("claude", limitType), prompts.usageLimitTryingAgainLine("codex", limitType));
      same(prompts.usageLimitLiftedLine("claude", limitType, waitedMs), prompts.usageLimitLiftedLine("codex", limitType, waitedMs));
      same(prompts.waitEndedLine({ kind: "usageLimit", agent: "claude", limitType }), prompts.waitEndedLine({ kind: "usageLimit", agent: "codex", limitType }));
    }),
    { numRuns: 200 },
  );
});

test("a UsageLimitLifted record without limitType decodes with null", () => {
  const frame = JSON.stringify({ type: "event", run: 1, seq: 1, time: "2026-11-03T19:13:00.000Z", event: { _tag: "Notified", event: { _tag: "UsageLimitLifted", agent: "codex", waitedMs: 1 } } });
  const decoded = decodeServer(frame);
  assert.ok(Result.isSuccess(decoded), JSON.stringify(decoded));
  const message = decoded.success;
  assert.ok(message.type === "event" && message.event._tag === "Notified" && message.event.event._tag === "UsageLimitLifted");
  assert.equal(message.event.event.limitType, null);
});

// Issue #264: a time read in an assumed zone names the zone and why; a refusal whose end cannot be read is quoted, and no
// line says there is no stated end.
const UTC_ZONE = "UTC" as TimeZoneName;
const NO_END: LimitWaitBasis = { kind: "noKnownEnd", attempt: 2, passed: null };

test("a reset read in an assumed zone names the zone and why; an instant's names none (role names)", () => {
  const zoned = prompts.usageLimitWaitLine("codex", CODEX_USAGE_LIMIT_TYPE, { kind: "reset", assumedZone: UTC_ZONE }, UNTIL, "M");
  assert.equal(zoned, `${roleAndAgent("codex")}: usage limit reached; Interloq waits until 2026-11-03 20:14 UTC, then continues; ${theRoleAndAgent("codex")} stated the time with no time zone, and Interloq read it in UTC, the local time zone of the container the command-line program of ${theRoleAndAgent("codex")} runs in, where it writes its times`);
  const past = prompts.usageLimitWaitLine("codex", CODEX_USAGE_LIMIT_TYPE, { kind: "pastReset", namedMs: UNTIL - 60_000, assumedZone: UTC_ZONE }, UNTIL, "M");
  assert.ok(past.endsWith(`; ${theRoleAndAgent("codex")} stated the time with no time zone, and Interloq read it in UTC, the local time zone of the container the command-line program of ${theRoleAndAgent("codex")} runs in, where it writes its times`), past);
  const plain = prompts.usageLimitWaitLine("claude", "five_hour", { kind: "reset", assumedZone: null }, UNTIL, "M");
  assert.equal(plain, `${roleAndAgent("claude")}: five-hour session limit reached; Interloq waits until 2026-11-03 20:14 UTC, then continues`);
});

test("a wait with no known end quotes the refusal, saying its message did not match a form Interloq reads (role names)", () => {
  assert.equal(
    prompts.usageLimitWaitLine("codex", CODEX_QUOTA_TYPE, NO_END, UNTIL, "Quota exceeded."),
    `${roleAndAgent("codex")}: quota reached; its message did not match a form Interloq reads, so Interloq does not know when the limit ends: "Quota exceeded.". Interloq makes try 2 at 2026-11-03 20:14 UTC, and tries every 5 minutes until ${theRoleAndAgent("codex")} accepts a request`,
  );
  assert.equal(
    prompts.usageLimitWaitLine("codex", CODEX_QUOTA_TYPE, NO_END, UNTIL, null),
    `${roleAndAgent("codex")}: quota reached; its message did not match a form Interloq reads, so Interloq does not know when the limit ends. Interloq makes try 2 at 2026-11-03 20:14 UTC, and tries every 5 minutes until ${theRoleAndAgent("codex")} accepts a request`,
  );
  const quoting = prompts.usageLimitWaitLine("codex", CODEX_QUOTA_TYPE, NO_END, UNTIL, "no stated end");
  assert.ok(quoting.includes('"no stated end"'), quoting);
  assert.ok(!prompts.usageLimitActivity(CODEX_QUOTA_TYPE, NO_END, UNTIL).includes("no stated end"));
});

test("property: the quoted line holds the message verbatim and, without it, never says no stated end", () => {
  fc.assert(
    fc.property(fc.string(), fc.constantFrom<string | null>(null, CODEX_USAGE_LIMIT_TYPE, "five_hour"), fc.constantFrom("claude" as const, "codex" as const), (message, limitType, agent) => {
      const line = prompts.usageLimitWaitLine(agent, limitType, NO_END, UNTIL, message);
      const at = line.indexOf(`"${message}"`);
      assert.ok(at >= 0, line);
      const rest = line.slice(0, at) + line.slice(at + message.length + 2);
      assert.ok(!rest.includes("no stated end"), rest);
      for (const b of BASES.filter((x) => x.kind !== "noKnownEnd")) assert.ok(!prompts.usageLimitWaitLine(agent, limitType, b, UNTIL, null).includes("no stated end"));
    }),
    { numRuns: 200 },
  );
});

// Issue #264 (S4): the one line of a run of refusals of the same limit.
test("the aggregate line of a run of refusals names the agent, the limit, the count, the times and the next try (role names)", () => {
  const first = Date.UTC(2026, 10, 10, 1, 10);
  const latest = first + 600_000;
  assert.equal(
    prompts.limitRefusalsLine("codex", CODEX_USAGE_LIMIT_TYPE, 3, first, latest, latest + 300_000),
    `${roleAndAgent("codex")}: usage limit; the request was refused 3 times, from 2026-11-10 01:10 UTC to 2026-11-10 01:20 UTC, the latest try at 2026-11-10 01:20 UTC; next try at 2026-11-10 01:25 UTC`,
  );
  assert.equal(
    prompts.limitRefusalsLine("claude", "five_hour", 2, first, latest, latest + 300_000).replace(roleAndAgent("claude"), roleAndAgent("codex")),
    prompts.limitRefusalsLine("codex", "five_hour", 2, first, latest, latest + 300_000),
  );
});

// Issue #264 (W2-R1-2): a stated time already past after its one try is worded as passed, never as an unreadable message.
test("a wait whose stated time has passed names that time and never says the message was unreadable (role names)", () => {
  fc.assert(
    fc.property(fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2027, 0, 1) }), fc.integer({ min: 1, max: 500 }), fc.constantFrom<TimeZoneName | null>(null, UTC_ZONE), (namedMs, attempt, assumedZone) => {
      const basis: LimitWaitBasis = { kind: "noKnownEnd", attempt, passed: { namedMs, assumedZone } };
      const untilMs = namedMs + 86_400_000;
      for (const text of [prompts.usageLimitWaitLine("codex", CODEX_USAGE_LIMIT_TYPE, basis, untilMs, "M"), prompts.usageLimitActivity(CODEX_USAGE_LIMIT_TYPE, basis, untilMs)]) {
        assert.ok(text.includes(prompts.utcMinute(namedMs)), text);
        assert.ok(text.includes("has passed"), text);
        for (const denied of ["did not match", "no time read", "no stated end"]) assert.ok(!text.includes(denied), text);
      }
    }),
  );
  assert.equal(
    prompts.usageLimitWaitLine("codex", CODEX_USAGE_LIMIT_TYPE, { kind: "noKnownEnd", attempt: 2, passed: { namedMs: Date.UTC(2026, 10, 11, 10, 3), assumedZone: UTC_ZONE } }, UNTIL, "M"),
    `${roleAndAgent("codex")}: usage limit reached; the time it named to try again, 2026-11-11 10:03 UTC, has passed, read in UTC, the local time zone of the container the command-line program of ${theRoleAndAgent("codex")} runs in, where it writes its times, so Interloq does not know when the limit ends. Interloq makes try 2 at 2026-11-03 20:14 UTC, and tries every 5 minutes until ${theRoleAndAgent("codex")} accepts a request`,
  );
  // W3-R2-S18-1: with no zone assumed, the line carries no zone clause.
  assert.equal(
    prompts.usageLimitWaitLine("codex", CODEX_USAGE_LIMIT_TYPE, { kind: "noKnownEnd", attempt: 2, passed: { namedMs: Date.UTC(2026, 10, 11, 10, 3), assumedZone: null } }, UNTIL, "M"),
    `${roleAndAgent("codex")}: usage limit reached; the time it named to try again, 2026-11-11 10:03 UTC, has passed, so Interloq does not know when the limit ends. Interloq makes try 2 at 2026-11-03 20:14 UTC, and tries every 5 minutes until ${theRoleAndAgent("codex")} accepts a request`,
  );
  assert.equal(
    prompts.usageLimitActivity(CODEX_USAGE_LIMIT_TYPE, { kind: "noKnownEnd", attempt: 2, passed: { namedMs: Date.UTC(2026, 10, 11, 10, 3), assumedZone: null } }, UNTIL),
    "usage limit reached, the time it named, 2026-11-11 10:03 UTC, has passed — try 2 at 2026-11-03 20:14 UTC, every 5 minutes",
  );
});

test("waitLineQuotesRefusal is true only for a wait with no time read", () => {
  assert.equal(prompts.waitLineQuotesRefusal(NO_END), true);
  assert.equal(prompts.waitLineQuotesRefusal({ kind: "noKnownEnd", attempt: 1, passed: { namedMs: 0, assumedZone: null } }), false);
  assert.equal(prompts.waitLineQuotesRefusal({ kind: "reset", assumedZone: null }), false);
  assert.equal(prompts.waitLineQuotesRefusal({ kind: "pastReset", namedMs: 0, assumedZone: null }), false);
});
