// The page's color schemes and modes (pure, also imported by the browser and by web/vite.config.ts; issue #290).
//
// m3-svelte ships ten schemes in etc/livetheme/, each one rule whose selector is `:root, .m3-theme {` and which
// computes every `--m3c-*` role from `--m3v-source`, choosing light or dark only through `light-dark()`. Built in
// unchanged, the last would win; so each is scoped to the root element's `data-color-scheme` (scopedSchemeCss), and
// the mode sets `color-scheme` through `data-color-mode`, which every `light-dark()` follows.
import { Data, Result } from "effect";

/** Every scheme m3-svelte provides, the default first. */
export const COLOR_SCHEMES = [
  "vibrant2025",
  "vibrant2021",
  "tonalspot2025",
  "tonalspot2021",
  "expressive2025",
  "expressive2021",
  "neutral2025",
  "neutral2021",
  "fruitsalad2021",
  "rainbow2021",
] as const;
export type ColorScheme = (typeof COLOR_SCHEMES)[number];
export const DEFAULT_COLOR_SCHEME: ColorScheme = "vibrant2025";
export const isColorScheme = (value: unknown): value is ColorScheme =>
  typeof value === "string" && (COLOR_SCHEMES as readonly string[]).includes(value);

/** Follow the system, light, dark: the schemes support no further mode (no contrast level). */
export const COLOR_MODES = ["system", "light", "dark"] as const;
export type ColorMode = (typeof COLOR_MODES)[number];
export const DEFAULT_COLOR_MODE: ColorMode = "system";
export const isColorMode = (value: unknown): value is ColorMode =>
  typeof value === "string" && (COLOR_MODES as readonly string[]).includes(value);

/** What the page shows: its scheme and its mode. */
export type Display = Readonly<{ scheme: ColorScheme; mode: ColorMode }>;
export const DEFAULT_DISPLAY: Display = { scheme: DEFAULT_COLOR_SCHEME, mode: DEFAULT_COLOR_MODE };

export const COLOR_SCHEME_ATTRIBUTE = "data-color-scheme";
export const COLOR_MODE_ATTRIBUTE = "data-color-mode";
/** The selector every scheme file of m3-svelte opens with. */
export const SCHEME_SELECTOR = ":root, .m3-theme {";

/** A scheme file whose shape is not the one scopedSchemeCss scopes. */
export class SchemeShapeChanged extends Data.TaggedError("SchemeShapeChanged")<{
  readonly scheme: ColorScheme;
  readonly reason: "missing" | "repeated";
}> {}

/** A scheme's stylesheet applied only where the root element names it. */
export const scopedSchemeCss = (scheme: ColorScheme, css: string): Result.Result<string, SchemeShapeChanged> => {
  const parts = css.split(SCHEME_SELECTOR);
  return parts.length === 2
    ? Result.succeed(parts.join(`${schemeSelector(scheme)} {`))
    : Result.fail(new SchemeShapeChanged({ scheme, reason: parts.length < 2 ? "missing" : "repeated" }));
};

/** The root element naming a scheme; the default's also matches a root that names none, so the page is never uncolored. */
const schemeSelector = (scheme: ColorScheme): string => {
  const named = `:root[${COLOR_SCHEME_ATTRIBUTE}="${scheme}"]`;
  return scheme === DEFAULT_COLOR_SCHEME ? `:root:not([${COLOR_SCHEME_ATTRIBUTE}]), ${named}` : named;
};
