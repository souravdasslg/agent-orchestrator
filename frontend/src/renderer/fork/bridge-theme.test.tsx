import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../components/ui/tooltip";
import { createAppI18n } from "../i18n/instance";
import { useUiStore } from "../stores/ui-store";

const shellState = vi.hoisted(() => ({ enabled: true }));

vi.mock("../lib/shell/shell-flag", () => ({
	shellEnabled: () => shellState.enabled,
}));

vi.mock("../hooks/useSettings", () => ({
	settingsQueryKey: ["settings"],
	useSettings: () => ({
		settings: {
			defaultSessionMode: "chat",
			harnessDefaults: {},
			chatHarnesses: ["claude-code"],
			client: "",
			localEnabled: true,
			cloudEnabled: false,
			cloudControlPlaneUrl: "",
			trackerIntakeEnabled: false,
		},
		isLoading: false,
		error: null,
	}),
	useUpdateCommitAttribution: () => ({ update: vi.fn(), saving: false, error: null }),
	useUpdateSessionInterface: () => ({ update: vi.fn(), saving: false, error: null }),
	useUpdateSessionRetention: () => ({ update: vi.fn(), saving: false, error: null }),
	useUpdateCanvas: () => ({ update: vi.fn(), saving: false, error: null }),
	useUpdateSkillSharing: () => ({ update: vi.fn(), saving: false, error: null }),
	useUpdateVersionRefresh: () => ({ update: vi.fn(), saving: false, error: null }),
}));

vi.mock("../hooks/useEditorHandoff", () => ({
	useEditorPreference: () => ({ data: { editors: [] }, isPending: false, isError: false }),
	useSetPreferredEditor: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
}));

vi.mock("../components/settings/DefaultCloudSandboxRow", () => ({ DefaultCloudSandboxSection: () => null }));
vi.mock("../components/settings/DataRetentionSection", () => ({ DataRetentionSection: () => null }));
vi.mock("../components/settings/CliLinkSettingsRow", () => ({ CliLinkSettings: () => null }));
vi.mock("../components/fork/GeneralStayAwakeRow", () => ({ GeneralStayAwakeRow: () => null }));

import { GeneralSettingsSection } from "../components/settings/GeneralSettingsSection";
import { buildChoiceCommands, buildSettingsCommands, searchSettings, type PalettePreferences } from "../lib/palette-registry";
import { applyForkThemeScope, BRIDGE_TERMINAL_PALETTES } from "../lib/shell/bridge-theme";
import { buildTerminalThemes } from "../lib/terminal-themes";
import {
	applyDocumentThemeStyle,
	previewDocumentThemeStyle,
	readStoredThemePreference,
	readStoredThemeStyle,
	themeStorageKey,
	themeStyleStorageKey,
} from "../lib/theme";
import { DEFAULT_THEME_STYLE } from "../lib/theme-palettes";

const SAMPLE_PREFS: PalettePreferences = {
	themePreference: "dark",
	themeStyle: "nord",
	locale: "en",
	terminalClickMode: "app",
	chatSendKeyMode: "enter",
	chatFollowUpMode: "queue",
	toggles: {},
};

beforeEach(() => {
	shellState.enabled = true;
	window.localStorage.clear();
	delete document.documentElement.dataset.bhq;
	delete document.documentElement.dataset.theme;
	delete document.documentElement.dataset.styleTheme;
	useUiStore.setState({ developerMode: false, themePreference: "dark", themeStyle: DEFAULT_THEME_STYLE });
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	delete document.documentElement.dataset.bhq;
	delete document.documentElement.dataset.theme;
	delete document.documentElement.dataset.styleTheme;
});

describe("Bridge-only theme under fork shell", () => {
	it("sets data-bhq only when shell is enabled and clears it when off", () => {
		shellState.enabled = true;
		applyForkThemeScope();
		expect(document.documentElement.dataset.bhq).toBe("1");

		shellState.enabled = false;
		applyForkThemeScope();
		expect(document.documentElement.dataset.bhq).toBeUndefined();
	});

	it("hides the Color Theme picker in General Settings while keeping Light/Dark/System", () => {
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		render(
			<QueryClientProvider client={queryClient}>
				<TooltipProvider>
					<GeneralSettingsSection />
				</TooltipProvider>
			</QueryClientProvider>,
		);

		expect(screen.queryByRole("button", { name: /color theme/i })).toBeNull();
		expect(screen.getByRole("button", { name: "Theme" })).toBeInTheDocument();

		cleanup();
		shellState.enabled = false;
		render(
			<QueryClientProvider client={queryClient}>
				<TooltipProvider>
					<GeneralSettingsSection />
				</TooltipProvider>
			</QueryClientProvider>,
		);
		expect(screen.getByRole("button", { name: "Color Theme" })).toBeInTheDocument();
	});

	it("hides the color-theme command, search hit, and choice list in the palette", () => {
		const i18n = createAppI18n();
		const commands = buildSettingsCommands(i18n.t, { developerMode: true, diagnostics: true, mac: true, prefs: SAMPLE_PREFS });
		expect(commands.some((c) => c.id === "setting:color-theme")).toBe(false);
		expect(commands.some((c) => c.id === "setting:theme")).toBe(true);

		const hits = searchSettings(i18n.t, "color theme", [{ id: "general", label: "General" }], {
			developerMode: true,
			diagnostics: true,
			mac: true,
		});
		expect(hits.some((h) => h.id === "setting:color-theme")).toBe(false);
		expect(buildChoiceCommands("color-theme", i18n.t, SAMPLE_PREFS)).toEqual([]);

		shellState.enabled = false;
		expect(buildChoiceCommands("color-theme", i18n.t, SAMPLE_PREFS).length).toBeGreaterThan(1);
	});

	it("ignores stored ao.theme-style and clears data-style-theme under Bridge", () => {
		window.localStorage.setItem(themeStyleStorageKey, "nord");
		document.documentElement.dataset.styleTheme = "nord";

		expect(readStoredThemeStyle()).toBe(DEFAULT_THEME_STYLE);
		applyDocumentThemeStyle("dracula");
		expect(document.documentElement.dataset.styleTheme).toBeUndefined();

		previewDocumentThemeStyle("nord", DEFAULT_THEME_STYLE);
		expect(document.documentElement.dataset.styleTheme).toBeUndefined();
	});

	it("starts new installs in Dark while preserving saved Light, Dark, or System choices", () => {
		expect(readStoredThemePreference()).toBe("dark");

		for (const saved of ["light", "dark", "system"] as const) {
			window.localStorage.setItem(themeStorageKey, saved);
			expect(readStoredThemePreference()).toBe(saved);
		}

		window.localStorage.removeItem(themeStorageKey);
		shellState.enabled = false;
		expect(readStoredThemePreference()).toBe("system");
	});

	it("gives xterm Bridge dark and light palettes (always opaque) when shell is on, and upstream palettes when off", () => {
		vi.spyOn(window, "getComputedStyle").mockReturnValue({
			getPropertyValue: (name: string) =>
				({
					"--color-bg-terminal-opaque": "#18181b",
					"--color-text-terminal": "#d6d6d6",
					"--color-working": "#60a5fa",
					"--color-term-red": "#f05d5e",
					"--color-term-green": "#44c97a",
					"--color-term-blue": "#5b9cff",
				})[name] ?? "",
		} as CSSStyleDeclaration);

		shellState.enabled = true;
		const bridge = buildTerminalThemes(true);
		expect(bridge.dark.background).toBe(BRIDGE_TERMINAL_PALETTES.dark.background);
		expect(bridge.dark.foreground).toBe(BRIDGE_TERMINAL_PALETTES.dark.foreground);
		expect(bridge.dark.cursor).toBe(BRIDGE_TERMINAL_PALETTES.dark.cursor);
		expect(bridge.dark.selectionBackground).toBe(BRIDGE_TERMINAL_PALETTES.dark.selectionBackground);
		expect(bridge.dark.red).toBe("#f05d5e");
		expect(bridge.dark.green).toBe("#44c97a");

		expect(bridge.light.background).toBe(BRIDGE_TERMINAL_PALETTES.light.background);
		expect(bridge.light.foreground).toBe(BRIDGE_TERMINAL_PALETTES.light.foreground);
		expect(bridge.light.cursor).toBe(BRIDGE_TERMINAL_PALETTES.light.cursor);
		expect(bridge.light.selectionBackground).toBe(BRIDGE_TERMINAL_PALETTES.light.selectionBackground);

		shellState.enabled = false;
		const upstream = buildTerminalThemes(true);
		expect(upstream.dark.background).toBe("#00000000");
		expect(upstream.dark.foreground).toBe("#d6d6d6");
		expect(upstream.dark.cursor).toBe("#60a5fa");
	});
});
