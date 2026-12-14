// Issue #290: every display written is read back, and a stored value of any other shape reads field by field.
import { describe, expect, test } from "vitest";
import fc from "fast-check";
import { COLOR_MODES, COLOR_SCHEMES, DEFAULT_DISPLAY, isColorMode, isColorScheme } from "../../src/colorScheme.ts";
import { readDisplay, type StorageLike, writeDisplay } from "./storage.ts";

const RUNS = { numRuns: 300, seed: 20261214 };
const memory = (): StorageLike & { items: Map<string, string> } => {
  const items = new Map<string, string>();
  return { items, getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v) };
};
const arbDisplay = fc.record({ scheme: fc.constantFrom(...COLOR_SCHEMES), mode: fc.constantFrom(...COLOR_MODES) });

describe("the remembered display, by property", () => {
  test("every display written reads back equal", () => {
    fc.assert(fc.property(arbDisplay, (display) => {
      const m = memory();
      writeDisplay(display, () => m);
      expect(readDisplay(() => m)).toEqual({ ok: true, value: display });
    }), RUNS);
  });

  test("any stored text reads each field as itself where it is a member of its tuple, else its default", () => {
    const field = fc.oneof(fc.constantFrom<unknown>(...COLOR_SCHEMES, ...COLOR_MODES), fc.jsonValue());
    const text = fc.oneof(
      fc.string(),
      fc.jsonValue().map((v) => JSON.stringify(v)),
      fc.record({ scheme: field, mode: field }).map((v) => JSON.stringify(v)),
    );
    fc.assert(fc.property(text, (stored) => {
      const m = memory();
      m.items.set("interloq.display", stored);
      let parsed: unknown;
      try {
        parsed = JSON.parse(stored);
      } catch {
        parsed = null;
      }
      const object = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
      expect(readDisplay(() => m)).toEqual({
        ok: true,
        value: {
          scheme: isColorScheme(object.scheme) ? object.scheme : DEFAULT_DISPLAY.scheme,
          mode: isColorMode(object.mode) ? object.mode : DEFAULT_DISPLAY.mode,
        },
      });
    }), RUNS);
  });
});
