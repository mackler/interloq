// The entry point of the page: the M3 styles and theme, every color scheme, the remembered display, then the app.
// The M3 styles and theme are imported by theme.css: m3-svelte exports them under the "style" condition,
// which Vite applies to CSS @import. Issue #290: every scheme comes from virtual:color-schemes.css (web/vite.config.ts),
// and the remembered display is applied before the app mounts, so no frame shows another.
import "./theme.css";
import "virtual:color-schemes.css";
import { mount } from "svelte";
import App from "./components/App.svelte";
import { DEFAULT_DISPLAY } from "../../src/colorScheme.ts";
import { applyDisplay } from "./display.ts";
import { readDisplay } from "./storage.ts";

const stored = readDisplay();
applyDisplay(document.documentElement, stored.ok ? stored.value : DEFAULT_DISPLAY);
const target = document.getElementById("app");
if (target !== null) mount(App, { target });
