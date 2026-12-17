import { aoBridge } from "./bridge";
import { applyForkThemeScope, forkBridgeThemeOnly } from "./shell/bridge-theme";
import { applyWindowMaterial, readStoredWindowMaterial } from "./shell/window-material";
import { applyDocumentTheme, applyDocumentThemeStyle, readStoredThemePreference, readStoredThemeStyle, resolveTheme } from "./theme";
import { applyNewDesktopUi } from "./new-desktop-ui";
import { applyPointerCursor, readStoredPointerCursor } from "./pointer-cursor";
import { applyWindowTranslucency, readStoredWindowTranslucency } from "./window-translucency";

// Runs as the first main.tsx import, before styles.css, so data-theme and
// data-style-theme are set before token CSS paints (avoids a flash on load).
// Window transparency applies here too, so the startup loader is translucent
// and main sets vibrancy before it shows the window. The theme preference goes
// to main now as well: the vibrancy material follows nativeTheme, and the
// shell only sends it after the loader, so a light app on a dark Mac (or the
// reverse) would otherwise show its loader over the wrong material.
applyForkThemeScope();
const themePreference = readStoredThemePreference();
applyDocumentTheme(resolveTheme(themePreference));
applyDocumentThemeStyle(readStoredThemeStyle());
if (forkBridgeThemeOnly()) {
	applyWindowMaterial(readStoredWindowMaterial());
} else {
	applyWindowTranslucency(readStoredWindowTranslucency());
}
applyNewDesktopUi();
// The Interface v2 switch is gone; drop its saved value.
try {
	window.localStorage?.removeItem("ao.newDesktopUi");
} catch {
	// Storage can be unavailable; the stale key is harmless.
}
applyPointerCursor(readStoredPointerCursor());
void aoBridge.theme?.set(themePreference)?.catch(() => undefined);
