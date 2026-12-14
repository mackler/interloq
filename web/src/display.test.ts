// Issue #290: the root element names the display's scheme and mode.
import { describe, expect, test } from "vitest";
import { COLOR_MODE_ATTRIBUTE, COLOR_SCHEME_ATTRIBUTE } from "../../src/colorScheme.ts";
import { applyDisplay } from "./display.ts";

describe("applyDisplay", () => {
  test("names the scheme and the mode on the root, a second display replacing both", () => {
    const root = document.createElement("html");
    applyDisplay(root, { scheme: "neutral2021", mode: "dark" });
    expect(root.getAttribute(COLOR_SCHEME_ATTRIBUTE)).toBe("neutral2021");
    expect(root.getAttribute(COLOR_MODE_ATTRIBUTE)).toBe("dark");
    applyDisplay(root, { scheme: "rainbow2021", mode: "system" });
    expect(root.getAttribute(COLOR_SCHEME_ATTRIBUTE)).toBe("rainbow2021");
    expect(root.getAttribute(COLOR_MODE_ATTRIBUTE)).toBe("system");
  });
});
