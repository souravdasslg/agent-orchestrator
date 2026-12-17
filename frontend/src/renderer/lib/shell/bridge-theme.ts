import type { ITheme } from "@xterm/xterm";
import type { ThemePreference, ThemeStyle } from "../theme";
import { DEFAULT_THEME_STYLE } from "../theme-palettes";
import { shellEnabled } from "./shell-flag";

export const BRIDGE_TERMINAL_PALETTES = {
	dark: {
		background: "#060c14",
		foreground: "#e9f5fb",
		cursor: "#5ef0ff",
		cursorAccent: "#060c14",
		selectionBackground: "rgba(94, 240, 255, 0.28)",
		selectionInactiveBackground: "rgba(124, 142, 156, 0.2)",
	},
	light: {
		background: "#f4f8fb",
		foreground: "#0b1a24",
		cursor: "#047a96",
		cursorAccent: "#f4f8fb",
		selectionBackground: "rgba(5, 150, 184, 0.22)",
		selectionInactiveBackground: "rgba(90, 109, 122, 0.16)",
	},
} as const;

export function forkBridgeThemeOnly(enabled = shellEnabled()): boolean {
	return enabled;
}

export function applyForkThemeScope(enabled = shellEnabled()): void {
	if (typeof document === "undefined") return;
	if (enabled) {
		document.documentElement.dataset.bhq = "1";
	} else {
		delete document.documentElement.dataset.bhq;
	}
}

export function forkDefaultThemePreference(enabled = shellEnabled()): ThemePreference {
	return enabled ? "dark" : "system";
}

export function resolveForkThemeStyle(style: ThemeStyle, enabled = shellEnabled()): ThemeStyle {
	return enabled ? DEFAULT_THEME_STYLE : style;
}

export function applyBridgeTerminalTheme(
	themes: { dark: ITheme; light: ITheme },
	enabled = shellEnabled(),
): { dark: ITheme; light: ITheme } {
	if (!enabled) return themes;
	return {
		dark: {
			...themes.dark,
			...BRIDGE_TERMINAL_PALETTES.dark,
			black: BRIDGE_TERMINAL_PALETTES.dark.background,
		},
		light: {
			...themes.light,
			...BRIDGE_TERMINAL_PALETTES.light,
			black: BRIDGE_TERMINAL_PALETTES.light.background,
		},
	};
}
