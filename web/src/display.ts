// The page's scheme and mode applied to its root element (issue #290), an edge: the attributes select one of the
// schemes built in by virtual:color-schemes.css and the color-scheme web/src/theme.css sets for the mode.
import { COLOR_MODE_ATTRIBUTE, COLOR_SCHEME_ATTRIBUTE, type Display } from "../../src/colorScheme.ts";

/** Names the display's scheme and mode on the root element; it decides nothing else. */
export const applyDisplay = (root: HTMLElement, display: Display): void => {
  root.setAttribute(COLOR_SCHEME_ATTRIBUTE, display.scheme);
  root.setAttribute(COLOR_MODE_ATTRIBUTE, display.mode);
};
