import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_SHORTCUTS } from "../../../../shared/shortcuts";
import { createAppI18n } from "../../../i18n/instance";
import { mobileStatusQueryKey } from "../../../lib/mobile-status-key";
import { useAnalyticsOptOutStore } from "../../../stores/analytics-opt-out-store";
import { useSoundNotificationsStore } from "../../../stores/sound-notifications-store";
import { useTelemetryPolicyStore } from "../../../stores/telemetry-policy-store";
import { useUiStore } from "../../../stores/ui-store";
import { appShortcutBus } from "../../../test/app-shortcut-bus";
import { SettingsPane, SettingsProvider, useSettingsPage } from "../../SettingsDialog";
import { SidebarProvider } from "../../ui/sidebar";
import { TooltipProvider } from "../../ui/tooltip";
import { ForkSettingsSidebarFooter, ForkSettingsSidebarNav } from "./ForkSettingsSidebarNav";
import { useForkSettingsStore } from "./fork-settings-store";
import { resolveForkSettingsTarget, searchForkSettings } from "./settings-model";

const mocks = vi.hoisted(() => ({
	shellOn: true,
	commitAttribution: false,
	defaultSessionMode: "chat" as "chat" | "tui",
	versionRefresh: true,
	skillSharing: true,
	sessionRetentionDays: 30,
	canvas: false,
	computerUse: true,
	stayAwakeOn: true,
	stayAwakeLidOn: true,
	updateSessionInterface: vi.fn(),
	updateVersionRefresh: vi.fn(),
	updateSkillSharing: vi.fn(),
	updateSessionRetention: vi.fn(),
	updateCanvas: vi.fn(),
	updateCommitAttribution: vi.fn(),
	setStayAwake: vi.fn(),
	setStayAwakeLid: vi.fn(),
	setPreferredEditor: vi.fn(),
	setTelemetryEnabled: vi.fn(),
	setAnalyticsOptOut: vi.fn(),
}));

vi.mock("../../../lib/shell/shell-flag", () => ({
	shellEnabled: () => mocks.shellOn,
}));

vi.mock("../../../lib/shell/window-material", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../../lib/shell/window-material")>()),
	windowMaterialSupported: () => true,
}));

vi.mock("../../../hooks/useSettings", () => ({
	settingsQueryKey: ["settings"],
	useSettings: () => ({
		settings: {
			defaultSessionMode: mocks.defaultSessionMode,
			versionRefresh: mocks.versionRefresh,
			skillSharing: mocks.skillSharing,
			sessionRetentionDays: mocks.sessionRetentionDays,
			canvas: mocks.canvas,
			computerUse: mocks.computerUse,
			commitAttribution: mocks.commitAttribution,
			cloudEnabled: true,
			localEnabled: true,
			botsExperience: true,
			chatHarnesses: ["claude-code", "codex"],
			harnessDefaults: {},
			client: "",
			cloudControlPlaneUrl: "",
			trackerIntakeEnabled: false,
		},
		isLoading: false,
		error: null,
	}),
	useUpdateSessionInterface: () => ({ update: mocks.updateSessionInterface, saving: false, error: null }),
	useUpdateVersionRefresh: () => ({ update: mocks.updateVersionRefresh, saving: false, error: null }),
	useUpdateSkillSharing: () => ({ update: mocks.updateSkillSharing, saving: false, error: null }),
	useUpdateSessionRetention: () => ({ update: mocks.updateSessionRetention, saving: false, error: null }),
	useUpdateCanvas: () => ({ update: mocks.updateCanvas, saving: false, error: null }),
	useUpdateCommitAttribution: () => ({ update: mocks.updateCommitAttribution, saving: false, error: null }),
}));

vi.mock("../../../hooks/useStayAwake", () => ({
	useStayAwake: () => ({
		supported: true,
		on: mocks.stayAwakeOn,
		lidOn: mocks.stayAwakeLidOn,
		active: mocks.stayAwakeOn,
		attention: false,
		busy: false,
		error: null,
		set: mocks.setStayAwake,
		setLid: mocks.setStayAwakeLid,
		toggle: vi.fn(),
		starting: false,
		stopping: false,
		stopBatteryPercent: 10,
	}),
}));

vi.mock("../../../hooks/useEditorHandoff", () => ({
	useEditorPreference: () => ({
		data: {
			preferredEditorId: "cursor",
			editors: [
				{ id: "cursor", name: "Cursor", kind: "editor", iconKey: "cursor" },
				{ id: "vscode", name: "VS Code", kind: "editor", iconKey: "vscode" },
			],
		},
		isPending: false,
		isError: false,
	}),
	useSetPreferredEditor: () => ({ mutate: mocks.setPreferredEditor, isPending: false, isError: false }),
}));

vi.mock("../../../hooks/useAgentReadinessQuery", () => ({
	agentReadinessQueryKey: ["agent-readiness"],
	useAgentReadinessQuery: () => ({
		data: {
			agents: [
				{ id: "claude-code", installation: { state: "installed" }, authentication: { state: "authorized" } },
				{ id: "codex", installation: { state: "installed" }, authentication: { state: "authorized" } },
				{ id: "cursor", installation: { state: "installed" }, authentication: { state: "unauthorized" } },
				{ id: "aider", installation: { state: "not_installed" }, authentication: { state: "unknown" } },
			],
		},
	}),
}));

vi.mock("../../../hooks/useTerminalShells", () => ({
	useTerminalShells: () => ({
		data: {
			default: { id: "zsh", name: "zsh", path: "/bin/zsh" },
			shells: [
				{ id: "zsh", name: "zsh", path: "/bin/zsh" },
				{ id: "bash", name: "bash", path: "/bin/bash" },
			],
		},
	}),
	checkTerminalShellPath: vi.fn().mockResolvedValue({ executable: true }),
}));

vi.mock("../../settings/HarnessSettingsSection", () => ({
	HarnessSettingsSection: ({ focusAgentId, startLogin }: { focusAgentId?: string; startLogin?: boolean }) => (
		<div data-focus-agent={focusAgentId} data-start-login={String(Boolean(startLogin))} data-testid="mock-harness-section">
			Mock Harness Section
		</div>
	),
}));

vi.mock("../../settings/BrowserProfilesSection", () => ({
	BrowserProfilesSection: () => <div data-testid="mock-browser-profiles">Browser Profiles</div>,
}));
vi.mock("../../settings/BrowserPasswordsSection", () => ({
	BrowserPasswordsSection: () => <div data-testid="mock-browser-passwords">Browser Passwords</div>,
}));
vi.mock("../../settings/BrowserDownloadsSection", () => ({
	BrowserDownloadsSection: () => <div data-testid="mock-browser-downloads">Browser Downloads</div>,
}));
vi.mock("../../settings/BrowserChromeSection", () => ({
	BrowserChromeSection: () => <div data-section="browserChrome" data-testid="mock-browser-chrome">Browser Chrome</div>,
	openChromeAgentsSettings: vi.fn(),
}));
vi.mock("../../settings/BrowserApprovalsSection", () => ({
	BrowserApprovalsSection: () => <div data-testid="mock-browser-approvals">Browser Approvals</div>,
}));
vi.mock("../../settings/ComputerUseSection", () => ({
	ComputerUseSection: () => <div data-testid="mock-computer-use">Computer Use</div>,
}));
vi.mock("../../settings/KeyboardShortcutsContent", () => ({
	KeyboardShortcutsContent: () => <div data-section="keyboard-shortcuts" data-testid="mock-shortcuts">Shortcuts Content</div>,
}));
vi.mock("../../settings/CliLinkSettingsRow", () => ({
	CliLinkSettings: () => <div className="settings-row-bar" data-testid="mock-cli-link">ao command</div>,
}));
vi.mock("../../settings/CliShadowSettingsRow", () => ({
	CliShadowSettingsRow: () => null,
}));
vi.mock("../../settings/ConnectorsSection", () => ({
	ConnectorsSection: () => <div data-testid="mock-connectors-section">Connectors Subview</div>,
}));
vi.mock("../../SessionMemoryPanel", () => ({
	MemoryDiagnostics: () => <div data-testid="mock-diagnostics-section">Diagnostics Subview</div>,
}));
vi.mock("../../settings/UpdatesSection", () => ({
	updateSettingsQueryKey: ["update-settings"],
	UpdatesSection: () => <div data-testid="mock-updates-section">Updates Section</div>,
}));
vi.mock("../../settings/ReportProblemContent", () => ({
	ReportProblemContent: () => <div data-testid="mock-report-problem">Report a problem</div>,
}));
vi.mock("../../NotificationCenter", () => ({
	NotificationCenter: () => <button aria-label="Notifications" type="button" />,
}));

function TestSettingsShell() {
	const layer = useSettingsPage();
	return (
		<div className="flex">
			{layer ? (
				<aside data-testid="test-settings-sidebar">
					<ForkSettingsSidebarNav layer={layer} />
					<ForkSettingsSidebarFooter onRequestInstall={vi.fn()} status={{ state: "idle" }} />
				</aside>
			) : null}
			<main>
				<SettingsPane />
			</main>
		</div>
	);
}

function renderForkSettings() {
	const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	queryClient.setQueryData(mobileStatusQueryKey, {
		enabled: false,
		keepAwake: { supported: true, enabled: true, lidSupported: true, lidClosed: true, lidActive: true },
	});
	return render(
		<QueryClientProvider client={queryClient}>
			<TooltipProvider>
				<SidebarProvider>
					<SettingsProvider>
						<TestSettingsShell />
					</SettingsProvider>
				</SidebarProvider>
			</TooltipProvider>
		</QueryClientProvider>,
	);
}

beforeEach(() => {
	mocks.shellOn = true;
	mocks.commitAttribution = false;
	mocks.defaultSessionMode = "chat";
	mocks.versionRefresh = true;
	mocks.skillSharing = true;
	mocks.sessionRetentionDays = 30;
	mocks.canvas = false;
	mocks.computerUse = true;
	mocks.stayAwakeOn = true;
	mocks.stayAwakeLidOn = true;
	mocks.updateSessionInterface.mockReset();
	mocks.updateVersionRefresh.mockReset();
	mocks.updateSkillSharing.mockReset();
	mocks.updateSessionRetention.mockReset();
	mocks.updateCanvas.mockReset();
	mocks.updateCommitAttribution.mockReset();
	mocks.setStayAwake.mockReset();
	mocks.setStayAwakeLid.mockReset();
	mocks.setPreferredEditor.mockReset();
	useForkSettingsStore.getState().reset();
	useUiStore.setState({
		settingsModal: null,
		themePreference: "dark",
		windowMaterial: "subtle",
		pointerCursor: false,
		projectAvatars: true,
		renderMath: false,
		chatSendKeyMode: "enter",
		chatFollowUpMode: "queue",
		terminalCopyOnSelect: true,
		terminalClickMode: "app",
		navigationGestures: true,
		developerMode: false,
		diagnostics: false,
		prView: false,
		modularSidebar: false,
		projectInstructions: false,
	});
	useSoundNotificationsStore.setState({ enabled: true, saving: false, saveError: false });
	useTelemetryPolicyStore.setState({
		view: { eventsEnabled: true, durabilitySupported: true, environmentVeto: false, state: "ready" } as never,
		saving: false,
		saveError: false,
		setEnabled: mocks.setTelemetryEnabled,
	});
	useAnalyticsOptOutStore.setState({
		optedOut: true,
		loaded: true,
		saving: false,
		loadError: false,
		saveError: false,
		load: vi.fn().mockResolvedValue(undefined),
		setOptedOut: mocks.setAnalyticsOptOut,
	});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("Bridge Settings model & deep links", () => {
	it("maps upstream section ids and focus labels to the Bridge Settings sections", () => {
		expect(resolveForkSettingsTarget({ scope: "global" })).toEqual({ section: "appearance", focusSetting: undefined });
		expect(resolveForkSettingsTarget({ scope: "global", section: "harness" })).toEqual({ section: "agents", focusSetting: undefined });
		expect(resolveForkSettingsTarget({ scope: "global", section: "browserProfiles" })).toEqual({ section: "browser", focusSetting: undefined });
		expect(resolveForkSettingsTarget({ scope: "global", section: "computerUse" })).toEqual({ section: "browser", focusSetting: "Computer use" });
		expect(resolveForkSettingsTarget({ scope: "global", section: "shortcuts" })).toEqual({ section: "shortcuts", focusSetting: undefined });
		expect(resolveForkSettingsTarget({ scope: "global", section: "updates" })).toEqual({ section: "about", focusSetting: undefined });
		expect(resolveForkSettingsTarget({ scope: "global", section: "help" })).toEqual({ section: "about", focusSetting: "Report a problem" });
		expect(resolveForkSettingsTarget({ scope: "global", section: "connectors" })).toEqual({ section: "labs", labsSubview: "connectors", focusSetting: undefined });
		expect(resolveForkSettingsTarget({ scope: "global", section: "diagnostics" })).toEqual({ section: "labs", labsSubview: "diagnostics", focusSetting: undefined });
		expect(resolveForkSettingsTarget({ scope: "global", section: "general", focusSetting: "Chat send key" })).toEqual({ section: "sessions", focusSetting: "Send key" });
		expect(resolveForkSettingsTarget({ scope: "global", section: "general", focusSetting: "Keep this Mac awake" })).toEqual({ section: "thisMac", focusSetting: "Keep this Mac awake" });
		expect(resolveForkSettingsTarget({ scope: "global", section: "general", focusSetting: "Developer mode" })).toEqual({ section: "labs", focusSetting: "Show experiments" });
		expect(resolveForkSettingsTarget({ scope: "global", section: "general", focusSetting: "Share usage analytics" })).toEqual({ section: "about", focusSetting: "Share usage analytics" });

		expect(resolveForkSettingsTarget({ scope: "global", section: "teams" }).section).toBe("team");
		for (const hidden of ["mobile", "remoteHosts", "billing", "compute", "apiKeys", "notifications", "coder"] as const) {
			expect(resolveForkSettingsTarget({ scope: "global", section: hidden }).section).toBe("appearance");
		}
	});

	it("omits hidden surfaces from search results and indexes attribution only while true", () => {
		const i18n = createAppI18n();
		const baseCtx = {
			developerMode: true,
			commitAttribution: false,
			windowMaterialSupported: true,
			mac: true,
			windows: false,
			isDev: true,
		};
		for (const hiddenQuery of ["mobile", "remote hosts", "billing", "color theme", "split panes", "orchestrator"]) {
			expect(searchForkSettings(i18n.t, hiddenQuery, baseCtx)).toEqual([]);
		}
		expect(searchForkSettings(i18n.t, "attribution", baseCtx)).toEqual([]);
		expect(searchForkSettings(i18n.t, "attribution", { ...baseCtx, commitAttribution: true })).toHaveLength(1);

		const sendHits = searchForkSettings(i18n.t, "send", baseCtx);
		expect(sendHits[0]?.section).toBe("sessions");
		expect(sendHits[0]?.hits.some((h) => h.id === "send-key")).toBe(true);
	});
});

describe("ForkSettingsPane & ForkSettingsSidebarNav", () => {
	it("renders exactly 9 app-only sections, excludes hidden sections, and closes on Back or Escape", async () => {
		useUiStore.getState().openGlobalSettings();
		renderForkSettings();

		const nav = screen.getByRole("navigation", { name: "Settings sections" });
		const buttons = within(nav).getAllByRole("button");
		expect(buttons).toHaveLength(9);
		expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
			"Appearance",
			"Agents",
			"Sessions and chat",
			"Browser and computer use",
			"Shortcuts",
			expect.stringMatching(/^This (Mac|computer)$/),
			"Team",
			"Labs",
			"Updates and about",
		]);
		for (const hidden of ["Mobile", "Remote hosts", "Upgrade", "Teams", "Compute", "API keys", "Notifications", "Coder"]) {
			expect(within(nav).queryByRole("button", { name: hidden })).toBeNull();
		}
		expect(screen.getByTestId("fork-settings-footer")).toHaveTextContent("builder hq");

		await userEvent.click(screen.getByTestId("fork-settings-back"));
		expect(useUiStore.getState().settingsModal).toBeNull();

		act(() => useUiStore.getState().openGlobalSettings());
		expect(screen.getByTestId("settings-page")).toHaveAttribute("data-fork-settings", "true");
		fireEvent.keyDown(document, { key: "Escape" });
		expect(useUiStore.getState().settingsModal).toBeNull();
	});

	it("searches settings, clears search on first Escape, and jumps to the matched section on Enter", async () => {
		useUiStore.getState().openGlobalSettings();
		renderForkSettings();

		const search = screen.getByTestId("fork-settings-search");
		await userEvent.type(search, "send");
		const results = screen.getByTestId("fork-settings-search-results");
		expect(within(results).getByRole("option", { name: /Send key/i })).toBeInTheDocument();

		fireEvent.keyDown(search, { key: "Escape" });
		expect(useUiStore.getState().settingsModal).not.toBeNull();
		expect(search).toHaveValue("");

		await userEvent.type(search, "send");
		fireEvent.keyDown(search, { key: "Enter" });
		expect(screen.getByTestId("fork-settings-section-sessions")).toBeInTheDocument();
		expect(search).toHaveValue("");
	});

	it("handles Cmd+1..9 section jumps across all 9 sections", () => {
		useUiStore.getState().openGlobalSettings();
		renderForkSettings();

		act(() => appShortcutBus.emit({ id: "jump-to-session", index: 4 }));
		expect(screen.getByTestId("fork-settings-section-shortcuts")).toBeInTheDocument();

		act(() => appShortcutBus.emit({ id: "jump-to-session", index: 8 }));
		expect(screen.getByTestId("fork-settings-section-about")).toBeInTheDocument();
	});

	it("wires Appearance controls without Color Theme picker", async () => {
		useUiStore.getState().openGlobalSettings();
		renderForkSettings();

		expect(screen.queryByRole("button", { name: /color theme/i })).toBeNull();
		expect(screen.getByRole("radiogroup", { name: "Window material" })).toBeInTheDocument();

		await userEvent.click(screen.getByRole("radio", { name: "Light" }));
		expect(useUiStore.getState().themePreference).toBe("light");

		await userEvent.click(screen.getByRole("radio", { name: /Glass/i }));
		expect(useUiStore.getState().windowMaterial).toBe("glass");

		await userEvent.click(screen.getByRole("switch", { name: "Pointing hand over buttons" }));
		expect(useUiStore.getState().pointerCursor).toBe(true);

		await userEvent.click(screen.getByRole("switch", { name: "Project avatars" }));
		expect(useUiStore.getState().projectAvatars).toBe(false);

		await userEvent.click(screen.getByRole("switch", { name: "Render math" }));
		expect(useUiStore.getState().renderMath).toBe(true);
	});

	it("wires Agents section with live readiness counts and passes deep-link props", () => {
		useUiStore.getState().openGlobalSettings("harness", { focusAgentId: "cursor", startLogin: true });
		renderForkSettings();

		expect(screen.getByTestId("fork-settings-section-agents")).toHaveTextContent("2 ready · 1 need action · 1 available");
		const harness = screen.getByTestId("mock-harness-section");
		expect(harness).toHaveAttribute("data-focus-agent", "cursor");
		expect(harness).toHaveAttribute("data-start-login", "true");
	});

	it("wires Sessions and chat rows to their stores and omits Open orchestrator on project click", async () => {
		useUiStore.getState().openGlobalSettings("general", { focusSetting: "Send key" });
		renderForkSettings();

		expect(screen.getByTestId("fork-settings-section-sessions")).toBeInTheDocument();
		expect(screen.queryByRole("switch", { name: /open orchestrator/i })).toBeNull();

		await userEvent.click(screen.getByRole("radio", { name: "Terminal" }));
		expect(mocks.updateSessionInterface).toHaveBeenCalledWith("tui");

		await userEvent.click(screen.getByRole("switch", { name: "Move open sessions to new versions automatically" }));
		expect(mocks.updateVersionRefresh).toHaveBeenCalledWith(false);

		await userEvent.click(screen.getByRole("switch", { name: "Share skills between agents" }));
		expect(mocks.updateSkillSharing).toHaveBeenCalledWith(false);

		await userEvent.click(screen.getByRole("radio", { name: "Steer" }));
		expect(useUiStore.getState().chatFollowUpMode).toBe("steer");

		await userEvent.click(screen.getByRole("switch", { name: "Copy on select" }));
		expect(useUiStore.getState().terminalCopyOnSelect).toBe(false);

		await userEvent.click(screen.getByRole("switch", { name: "Navigation gestures" }));
		expect(useUiStore.getState().navigationGestures).toBe(false);
	});

	it("combines Browser profiles, passwords, downloads, approvals, and Computer use on one page", () => {
		useUiStore.getState().openGlobalSettings("browserProfiles");
		renderForkSettings();

		expect(screen.getByTestId("fork-settings-section-browser")).toBeInTheDocument();
		expect(screen.getByTestId("mock-browser-profiles")).toBeInTheDocument();
		expect(screen.getByTestId("mock-browser-passwords")).toBeInTheDocument();
		expect(screen.getByTestId("mock-browser-downloads")).toBeInTheDocument();
		expect(screen.getByTestId("mock-browser-approvals")).toBeInTheDocument();
		expect(screen.getByTestId("mock-computer-use")).toBeInTheDocument();
	});

	it("shows the real shortcut count in Shortcuts and sidebar", () => {
		useUiStore.getState().openGlobalSettings("shortcuts");
		renderForkSettings();

		expect(screen.getByTestId("fork-settings-section-shortcuts")).toHaveTextContent(`${APP_SHORTCUTS.length} commands`);
		expect(screen.getByTestId("mock-shortcuts")).toBeInTheDocument();
	});

	it("renders Stay awake, Remote access, ao command, and Default editor on This Mac", () => {
		useUiStore.getState().openGlobalSettings("general", { focusSetting: "Keep this Mac awake" });
		renderForkSettings();

		expect(screen.getByTestId("fork-settings-section-thisMac")).toBeInTheDocument();
		expect(screen.getByRole("switch", { name: /keep this mac awake/i })).toHaveAttribute("aria-checked", "true");
		expect(screen.getByTestId("general-remote-access")).toBeInTheDocument();
		expect(screen.getByTestId("mock-cli-link")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Default editor" })).toBeInTheDocument();
	});

	it("hides Labs cards while Show experiments is off, omits Split panes & Bots, shows attribution only when true, and opens Connectors inline", async () => {
		useUiStore.getState().openGlobalSettings("general", { focusSetting: "Developer mode" });
		renderForkSettings();

		expect(screen.getByTestId("fork-settings-section-labs")).toBeInTheDocument();
		expect(screen.queryByTestId("labs-experiments-grid")).toBeNull();

		await userEvent.click(screen.getByRole("switch", { name: "Show experiments" }));
		expect(useUiStore.getState().developerMode).toBe(true);
		const grid = screen.getByTestId("labs-experiments-grid");
		expect(within(grid).queryByRole("switch", { name: /split panes/i })).toBeNull();
		expect(within(grid).queryByRole("switch", { name: /bots/i })).toBeNull();
		expect(within(grid).queryByRole("switch", { name: /attribution/i })).toBeNull();

		await userEvent.click(screen.getByTestId("labs-open-connectors"));
		expect(screen.getByTestId("fork-settings-labs-connectors")).toBeInTheDocument();
		expect(screen.getByTestId("mock-connectors-section")).toBeInTheDocument();

		fireEvent.keyDown(window, { key: "Escape" });
		expect(useUiStore.getState().settingsModal).not.toBeNull();
		expect(screen.getByTestId("fork-settings-section-labs")).toBeInTheDocument();

		cleanup();
		mocks.commitAttribution = true;
		useUiStore.setState({ developerMode: true });
		useUiStore.getState().openGlobalSettings("general", { focusSetting: "Developer mode" });
		renderForkSettings();
		expect(screen.getByRole("switch", { name: /attribution/i })).toBeInTheDocument();
	});

	it("renders Updates, Privacy, Help, and the Apache-2.0 Credits line on Updates and about", async () => {
		useUiStore.getState().openGlobalSettings("updates");
		renderForkSettings();

		expect(screen.getByTestId("fork-settings-section-about")).toBeInTheDocument();
		expect(await screen.findByTestId("mock-updates-section")).toBeInTheDocument();
		expect(screen.getByTestId("mock-report-problem")).toBeInTheDocument();
		expect(screen.getByTestId("settings-about-credits")).toHaveTextContent(
			"Builder HQ is built on the open-source Agent Orchestrator, under the Apache-2.0 licence.",
		);
		expect(screen.getByRole("switch", { name: "Share error reports" })).toBeInTheDocument();
		expect(screen.getByRole("switch", { name: "Share usage analytics" })).toBeInTheDocument();
	});

	it("falls back to upstream SettingsPane when shellEnabled() is off", () => {
		mocks.shellOn = false;
		useUiStore.getState().openGlobalSettings();
		renderForkSettings();

		const pane = screen.getByTestId("settings-page");
		expect(pane).not.toHaveAttribute("data-fork-settings", "true");
	});
});
