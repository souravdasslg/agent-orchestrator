import type { TFunction } from "i18next";
import { Palette } from "lucide-react";
import {
	Bot,
	FlaskConical,
	Globe,
	Info,
	Keyboard,
	Laptop,
	MessagesSquare,
	Users,
} from "@/components/app-icons";
import type { AppIcon } from "../../icons";
import type { UiSurface } from "../../../lib/ui-surfaces";
import { isMacPlatform } from "../../../lib/platform";
import type { GlobalSettingsSection, SettingsModal } from "../../../stores/ui-store";
import type { MessageKey } from "../../../i18n";

export type ForkSettingsSectionId =
	| "appearance"
	| "agents"
	| "sessions"
	| "browser"
	| "shortcuts"
	| "thisMac"
	| "team"
	| "labs"
	| "about";

export type LabsSubview = "connectors" | "diagnostics";

export interface ForkSettingsSectionDef {
	id: ForkSettingsSectionId;
	labelKey: MessageKey;
	icon: AppIcon;
	wide: boolean;
	agentsWidth?: boolean;
	aoTarget?: string;
	telemetrySurface: UiSurface;
}

export const FORK_SETTINGS_SECTIONS: readonly ForkSettingsSectionDef[] = [
	{
		id: "appearance",
		labelKey: "settings.bhq.nav.appearance",
		icon: Palette,
		wide: false,
		telemetrySurface: "settings_general",
	},
	{
		id: "agents",
		labelKey: "settings.bhq.nav.agents",
		icon: Bot,
		wide: false,
		agentsWidth: true,
		aoTarget: "settings-agents",
		telemetrySurface: "settings_agents",
	},
	{
		id: "sessions",
		labelKey: "settings.bhq.nav.sessions",
		icon: MessagesSquare,
		wide: true,
		telemetrySurface: "settings_general",
	},
	{
		id: "browser",
		labelKey: "settings.bhq.nav.browser",
		icon: Globe,
		wide: true,
		telemetrySurface: "settings_browser",
	},
	{
		id: "shortcuts",
		labelKey: "settings.bhq.nav.shortcuts",
		icon: Keyboard,
		wide: true,
		telemetrySurface: "settings_shortcuts",
	},
	{
		id: "thisMac",
		labelKey: "settings.bhq.nav.thisMac",
		icon: Laptop,
		wide: false,
		telemetrySurface: "settings_general",
	},
	{
		id: "team",
		labelKey: "settings.bhq.nav.team",
		icon: Users,
		wide: true,
		telemetrySurface: "settings_general",
	},
	{
		id: "labs",
		labelKey: "settings.bhq.nav.labs",
		icon: FlaskConical,
		wide: true,
		telemetrySurface: "settings_general",
	},
	{
		id: "about",
		labelKey: "settings.bhq.nav.about",
		icon: Info,
		wide: true,
		telemetrySurface: "settings_updates",
	},
];

export function forkSettingsSectionLabel(id: ForkSettingsSectionId, t: TFunction, mac = isMacPlatform()): string {
	if (id === "thisMac" && !mac) return t("settings.bhq.nav.thisComputer");
	const def = FORK_SETTINGS_SECTIONS.find((entry) => entry.id === id);
	return def ? t(def.labelKey) : id;
}

export function forkSettingsSectionDef(id: ForkSettingsSectionId): ForkSettingsSectionDef {
	return FORK_SETTINGS_SECTIONS.find((entry) => entry.id === id) ?? FORK_SETTINGS_SECTIONS[0];
}

export interface ResolvedForkSettingsTarget {
	section: ForkSettingsSectionId;
	focusSetting?: string;
	labsSubview?: LabsSubview;
}

const SESSION_FOCUS_RE =
	/\b(default view|session interface|send key|chat send|typing while|while agent|follow.?up|queue|steer|version|skill|retention|archived|terminal|shell|copy on select|sound|navigation|gesture)\b/i;
const MAC_FOCUS_RE =
	/\b(awake|sleep|lid|ao command|cli|default editor|preferred editor|remote access|webhook)\b/i;
const LABS_FOCUS_RE =
	/\b(experiment|developer|diagnostic|canvas|pr view|modular|project instructions|chrome|attribution|fresh machine|simulate|onboarding|connector)\b/i;
const ABOUT_FOCUS_RE =
	/\b(privacy|analytics|error event|error report|telemetry|update|version|help|report a problem|credit|licen[cs]e|about)\b/i;

function sectionForGeneralFocus(focusSetting: string | undefined): ForkSettingsSectionId {
	if (!focusSetting) return "appearance";
	const text = focusSetting.trim();
	if (MAC_FOCUS_RE.test(text)) return "thisMac";
	if (SESSION_FOCUS_RE.test(text)) return "sessions";
	if (LABS_FOCUS_RE.test(text)) return "labs";
	if (ABOUT_FOCUS_RE.test(text)) return "about";
	return "appearance";
}

const FOCUS_REWRITE_RULES: ReadonlyArray<[RegExp, string]> = [
	[/^chat send key$/i, "Send key"],
	[/^while agent is working$/i, "Typing while it works"],
	[/^default session interface$/i, "Default view"],
	[/^sound notifications$/i, "Play a sound"],
	[/^developer mode$/i, "Show experiments"],
	[/^pointer cursor$/i, "Pointing hand over buttons"],
	[/^repository avatars$/i, "Project avatars"],
	[/^share error events$/i, "Share error reports"],
	[/^simulate a new machine$/i, "Fresh machine"],
	[/^window transparency$/i, "Window material"],
];

function normalizeFocusLabel(label: string | undefined): string | undefined {
	if (!label) return undefined;
	const trimmed = label.trim();
	for (const [pattern, replacement] of FOCUS_REWRITE_RULES) {
		if (pattern.test(trimmed)) return replacement;
	}
	return trimmed;
}

export function resolveForkSettingsTarget(
	modal: Extract<SettingsModal, { scope: "global" }> | null,
): ResolvedForkSettingsTarget {
	const rawSection: GlobalSettingsSection | undefined = modal?.section;
	const focusSetting = normalizeFocusLabel(modal?.focusSetting);
	switch (rawSection) {
		case "harness":
			return { section: "agents", focusSetting };
		case "browserProfiles":
			return { section: "browser", focusSetting };
		case "computerUse":
			return { section: "browser", focusSetting: focusSetting ?? "Computer use" };
		case "shortcuts":
			return { section: "shortcuts", focusSetting };
		case "updates":
			return { section: "about", focusSetting };
		case "help":
			return { section: "about", focusSetting: focusSetting ?? "Report a problem" };
		case "connectors":
			return { section: "labs", labsSubview: "connectors", focusSetting };
		case "diagnostics":
			return { section: "labs", labsSubview: "diagnostics", focusSetting };
		case "mobile":
			if (focusSetting && MAC_FOCUS_RE.test(focusSetting)) {
				return { section: "thisMac", focusSetting };
			}
			return { section: "appearance" };
		// Upstream's cloud teams are hidden in this app, so the only team here is the one on this computer.
		case "teams":
			return { section: "team", focusSetting };
		case "remoteHosts":
		case "billing":
		case "compute":
		case "apiKeys":
		case "notifications":
		case "coder":
			return { section: "appearance" };
		case "general":
		case undefined:
			return { section: sectionForGeneralFocus(modal?.focusSetting), focusSetting };
	}
}

export interface ForkSettingsSearchVisibility {
	developerMode: boolean;
	commitAttribution: boolean;
	windowMaterialSupported: boolean;
	mac: boolean;
	windows: boolean;
	isDev: boolean;
	values?: Partial<Record<string, string>>;
}

export interface ForkSettingsSearchHit {
	id: string;
	section: ForkSettingsSectionId;
	title: string;
	subtitle: string;
	focus: string;
	value?: string;
	labsSubview?: LabsSubview;
}

export interface ForkSettingsSearchGroup {
	section: ForkSettingsSectionId;
	label: string;
	icon: AppIcon;
	hits: ForkSettingsSearchHit[];
}

interface SearchCatalogEntry {
	id: string;
	section: ForkSettingsSectionId;
	title: (t: TFunction) => string;
	subtitle: (t: TFunction) => string;
	focus: (t: TFunction) => string;
	keywords: string[];
	visible?: (ctx: ForkSettingsSearchVisibility) => boolean;
	labsSubview?: LabsSubview;
}

const FORK_SEARCH_ENTRIES: readonly SearchCatalogEntry[] = [
	{
		id: "mode",
		section: "appearance",
		title: (t) => t("settings.bhq.appearance.mode"),
		subtitle: (t) => t("settings.bhq.nav.appearance"),
		focus: (t) => t("settings.bhq.appearance.mode"),
		keywords: ["theme", "dark", "light", "system", "appearance", "look"],
	},
	{
		id: "window-material",
		section: "appearance",
		title: (t) => t("settings.windowMaterial"),
		subtitle: (t) => t("settings.bhq.nav.appearance"),
		focus: (t) => t("settings.windowMaterial"),
		keywords: ["solid", "subtle", "glass", "transparency", "translucency", "vibrancy", "blur"],
		visible: (ctx) => ctx.windowMaterialSupported,
	},
	{
		id: "language",
		section: "appearance",
		title: (t) => t("settings.language"),
		subtitle: (t) => t("settings.bhq.nav.appearance"),
		focus: (t) => t("settings.language"),
		keywords: ["locale", "translation", "english", "chinese", "japanese", "spanish", "french", "german"],
	},
	{
		id: "pointer-cursor",
		section: "appearance",
		title: (t) => t("settings.bhq.appearance.pointerLabel"),
		subtitle: (t) => t("settings.bhq.nav.appearance"),
		focus: (t) => t("settings.bhq.appearance.pointerLabel"),
		keywords: ["pointer", "cursor", "hand", "arrow", "mouse"],
	},
	{
		id: "project-avatars",
		section: "appearance",
		title: (t) => t("settings.bhq.appearance.avatarsLabel"),
		subtitle: (t) => t("settings.bhq.nav.appearance"),
		focus: (t) => t("settings.bhq.appearance.avatarsLabel"),
		keywords: ["repository", "avatars", "icons", "github"],
	},
	{
		id: "render-math",
		section: "appearance",
		title: (t) => t("settings.bhq.appearance.mathLabel"),
		subtitle: (t) => t("settings.bhq.nav.appearance"),
		focus: (t) => t("settings.bhq.appearance.mathLabel"),
		keywords: ["latex", "katex", "equations", "formulas", "math"],
	},
	{
		id: "agents",
		section: "agents",
		title: (t) => t("settings.bhq.nav.agents"),
		subtitle: (t) => t("settings.harness.viewLabel"),
		focus: (t) => t("settings.harness"),
		keywords: ["agent", "claude", "codex", "copilot", "cursor", "gemini", "install", "login", "account", "model", "usage"],
	},
	{
		id: "default-view",
		section: "sessions",
		title: (t) => t("settings.bhq.sessions.defaultView"),
		subtitle: (t) => t("settings.bhq.sessions.groupStarting"),
		focus: (t) => t("settings.bhq.sessions.defaultView"),
		keywords: ["chat", "terminal", "session interface", "default"],
	},
	{
		id: "version-refresh",
		section: "sessions",
		title: (t) => t("settings.versionRefresh.label"),
		subtitle: (t) => t("settings.bhq.sessions.groupStarting"),
		focus: (t) => t("settings.versionRefresh.label"),
		keywords: ["restart", "idle", "update", "version", "sessions"],
	},
	{
		id: "skill-sharing",
		section: "sessions",
		title: (t) => t("settings.skillSharing.label"),
		subtitle: (t) => t("settings.bhq.sessions.groupStarting"),
		focus: (t) => t("settings.skillSharing.label"),
		keywords: ["skills", "agents", "claude", "codex"],
	},
	{
		id: "session-retention",
		section: "sessions",
		title: (t) => t("settings.sessionRetention.label"),
		subtitle: (t) => t("settings.bhq.sessions.groupStarting"),
		focus: (t) => t("settings.sessionRetention.label"),
		keywords: ["delete", "archived", "retention", "cleanup", "purge", "days"],
	},
	{
		id: "send-key",
		section: "sessions",
		title: (t) => t("settings.bhq.sessions.sendKey"),
		subtitle: (t) => t("settings.bhq.sessions.groupTalking"),
		focus: (t) => t("settings.bhq.sessions.sendKey"),
		keywords: ["enter", "newline", "chat send", "submit", "cmd+enter"],
	},
	{
		id: "typing-while-works",
		section: "sessions",
		title: (t) => t("settings.bhq.sessions.typingWhileWorks"),
		subtitle: (t) => t("settings.bhq.sessions.groupTalking"),
		focus: (t) => t("settings.bhq.sessions.typingWhileWorks"),
		keywords: ["queue", "steer", "follow up", "running turn", "mid-turn"],
	},
	{
		id: "terminal-shell",
		section: "sessions",
		title: (t) => t("settings.terminalShell.label"),
		subtitle: (t) => t("settings.bhq.sessions.groupTerminal"),
		focus: (t) => t("settings.terminalShell.label"),
		keywords: ["zsh", "bash", "fish", "powershell", "shell", "executable", "terminal"],
	},
	{
		id: "copy-on-select",
		section: "sessions",
		title: (t) => t("settings.terminalCopyOnSelect"),
		subtitle: (t) => t("settings.bhq.sessions.groupTerminal"),
		focus: (t) => t("settings.terminalCopyOnSelect"),
		keywords: ["terminal copy", "selection", "clipboard"],
	},
	{
		id: "terminal-clicks",
		section: "sessions",
		title: (t) => t("settings.terminalClicks"),
		subtitle: (t) => t("settings.bhq.sessions.groupTerminal"),
		focus: (t) => t("settings.terminalClicks"),
		keywords: ["terminal mouse", "select text", "option drag", "send to app"],
	},
	{
		id: "play-sound",
		section: "sessions",
		title: (t) => t("settings.bhq.sessions.playSound"),
		subtitle: (t) => t("settings.bhq.sessions.groupHeadsUp"),
		focus: (t) => t("settings.bhq.sessions.playSound"),
		keywords: ["sound", "chime", "audio", "notifications"],
	},
	{
		id: "navigation-gestures",
		section: "sessions",
		title: (t) => t("settings.navigationGestures"),
		subtitle: (t) => t("settings.bhq.sessions.groupNavigation"),
		focus: (t) => t("settings.navigationGestures"),
		keywords: ["swipe", "trackpad", "back", "forward", "gestures"],
	},
	{
		id: "browser-profiles",
		section: "browser",
		title: (t) => t("settings.browserProfiles"),
		subtitle: (t) => t("settings.bhq.browser.groupBrowser"),
		focus: (t) => t("settings.browserProfiles.create"),
		keywords: ["browser", "profiles", "cookies", "import", "passwords", "downloads", "approvals", "chrome"],
	},
	{
		id: "computer-use",
		section: "browser",
		title: (t) => t("settings.computerUse"),
		subtitle: (t) => t("settings.bhq.browser.groupComputerUse"),
		focus: (t) => t("settings.computerUse"),
		keywords: ["cua", "driver", "desktop", "screen", "accessibility", "permissions", "computer use"],
	},
	{
		id: "shortcuts",
		section: "shortcuts",
		title: (t) => t("settings.bhq.nav.shortcuts"),
		subtitle: (t) => t("settings.keyboardShortcuts"),
		focus: (t) => t("settings.keyboardShortcuts"),
		keywords: ["keyboard", "keybindings", "hotkeys", "keys", "customize"],
	},
	{
		id: "stay-awake",
		section: "thisMac",
		title: (t) => t("mobile.keepAwake.label"),
		subtitle: (t) => t("settings.bhq.mac.groupAwake"),
		focus: (t) => t("mobile.keepAwake.label"),
		keywords: ["stay awake", "sleep", "caffeinate", "lid closed", "clamshell"],
	},
	{
		id: "remote-access",
		section: "thisMac",
		title: (t) => t("automations.hook.turnOnRemote"),
		subtitle: (t) => t("settings.bhq.mac.groupAwake"),
		focus: (t) => t("automations.hook.turnOnRemote"),
		keywords: ["remote access", "webhook", "hooks"],
	},
	{
		id: "cli-link",
		section: "thisMac",
		title: (t) => t("settings.cliLink.label"),
		subtitle: (t) => t("settings.bhq.mac.groupCli"),
		focus: (t) => t("settings.cliLink.label"),
		keywords: ["ao", "cli", "command line", "terminal command", "path"],
		visible: (ctx) => !ctx.windows,
	},
	{
		id: "default-editor",
		section: "thisMac",
		title: (t) => t("settings.defaultEditor.label"),
		subtitle: (t) => t("settings.bhq.mac.groupApps"),
		focus: (t) => t("settings.defaultEditor.label"),
		keywords: ["editor", "cursor", "vscode", "zed", "ide", "open in"],
	},
	{
		id: "team",
		section: "team",
		title: (t) => t("settings.bhq.nav.team"),
		subtitle: (t) => t("team.settings.connectTitle"),
		focus: (t) => t("team.settings.connectTitle"),
		keywords: ["team", "teammates", "share", "sharing", "activity", "live", "colleagues", "privacy"],
	},
	{
		id: "show-experiments",
		section: "labs",
		title: (t) => t("settings.bhq.labs.showExperiments"),
		subtitle: (t) => t("settings.bhq.nav.labs"),
		focus: (t) => t("settings.bhq.labs.showExperiments"),
		keywords: ["developer mode", "labs", "experimental", "beta", "advanced"],
	},
	{
		id: "diagnostics",
		section: "labs",
		title: (t) => t("settings.diagnostics"),
		subtitle: (t) => t("settings.bhq.labs.groupExperiments"),
		focus: (t) => t("settings.diagnostics"),
		keywords: ["memory", "cpu", "performance", "monitor"],
		visible: (ctx) => ctx.developerMode,
		labsSubview: "diagnostics",
	},
	{
		id: "canvas",
		section: "labs",
		title: (t) => t("settings.canvas"),
		subtitle: (t) => t("settings.bhq.labs.groupExperiments"),
		focus: (t) => t("settings.canvas"),
		keywords: ["design", "canvas", "experiment"],
		visible: (ctx) => ctx.developerMode,
	},
	{
		id: "pr-view",
		section: "labs",
		title: (t) => t("settings.prView"),
		subtitle: (t) => t("settings.bhq.labs.groupExperiments"),
		focus: (t) => t("settings.prView"),
		keywords: ["pull request", "pr", "stack"],
		visible: (ctx) => ctx.developerMode,
	},
	{
		id: "modular-sidebar",
		section: "labs",
		title: (t) => t("settings.modularSidebar"),
		subtitle: (t) => t("settings.bhq.labs.groupExperiments"),
		focus: (t) => t("settings.modularSidebar"),
		keywords: ["sidebar", "scrubber", "tabs"],
		visible: (ctx) => ctx.developerMode,
	},
	{
		id: "project-instructions",
		section: "labs",
		title: (t) => t("settings.projectInstructions"),
		subtitle: (t) => t("settings.bhq.labs.groupExperiments"),
		focus: (t) => t("settings.projectInstructions"),
		keywords: ["instructions", "rules", "project"],
		visible: (ctx) => ctx.developerMode,
	},
	{
		id: "connectors",
		section: "labs",
		title: (t) => t("settings.connectors"),
		subtitle: (t) => t("settings.bhq.labs.groupExperiments"),
		focus: (t) => t("settings.connectors"),
		keywords: ["mcp", "servers", "integrations", "tools"],
		visible: (ctx) => ctx.developerMode,
		labsSubview: "connectors",
	},
	{
		id: "chrome-agents",
		section: "labs",
		title: (t) => t("settings.chromeAgents.label"),
		subtitle: (t) => t("settings.bhq.labs.groupExperiments"),
		focus: (t) => t("settings.chromeAgents.label"),
		keywords: ["chrome", "extension", "browser"],
		visible: (ctx) => ctx.developerMode,
	},
	{
		id: "commit-attribution",
		section: "labs",
		title: (t) => t("settings.commitAttribution"),
		subtitle: (t) => t("settings.bhq.labs.groupExperiments"),
		focus: (t) => t("settings.commitAttribution"),
		keywords: ["attribution", "co-author", "commits"],
		visible: (ctx) => ctx.developerMode && ctx.commitAttribution,
	},
	{
		id: "fresh-machine",
		section: "labs",
		title: (t) => t("settings.bhq.labs.freshMachine"),
		subtitle: (t) => t("settings.bhq.labs.groupExperiments"),
		focus: (t) => t("settings.bhq.labs.freshMachine"),
		keywords: ["simulate", "new machine", "onboarding"],
		visible: (ctx) => ctx.developerMode && ctx.isDev,
	},
	{
		id: "updates",
		section: "about",
		title: (t) => t("settings.updates"),
		subtitle: (t) => t("settings.bhq.nav.about"),
		focus: (t) => t("settings.updates.automatic"),
		keywords: ["check for updates", "automatic", "channel", "stable", "nightly", "version", "about"],
	},
	{
		id: "error-reports",
		section: "about",
		title: (t) => t("settings.bhq.about.shareErrorReports"),
		subtitle: (t) => t("settings.bhq.about.groupPrivacy"),
		focus: (t) => t("settings.bhq.about.shareErrorReports"),
		keywords: ["privacy", "crash", "error", "telemetry", "diagnostics"],
	},
	{
		id: "analytics",
		section: "about",
		title: (t) => t("settings.analytics.label"),
		subtitle: (t) => t("settings.bhq.about.groupPrivacy"),
		focus: (t) => t("settings.analytics.label"),
		keywords: ["privacy", "analytics", "posthog", "tracking", "opt out"],
	},
	{
		id: "report-problem",
		section: "about",
		title: (t) => t("settings.reportProblem"),
		subtitle: (t) => t("settings.bhq.about.groupHelp"),
		focus: (t) => t("settings.reportProblem"),
		keywords: ["help", "support", "bug", "logs", "github", "discord", "email"],
	},
	{
		id: "credits",
		section: "about",
		title: (t) => t("settings.bhq.about.openSource"),
		subtitle: (t) => t("settings.bhq.about.groupCredits"),
		focus: (t) => t("settings.bhq.about.openSource"),
		keywords: ["credits", "licence", "license", "apache", "about"],
	},
];

export function searchForkSettings(
	t: TFunction,
	query: string,
	visibility: ForkSettingsSearchVisibility,
): ForkSettingsSearchGroup[] {
	const tokens = query
		.trim()
		.toLowerCase()
		.split(/\s+/)
		.filter(Boolean);
	if (tokens.length === 0) return [];

	const grouped = new Map<ForkSettingsSectionId, ForkSettingsSearchHit[]>();
	for (const entry of FORK_SEARCH_ENTRIES) {
		if (entry.visible && !entry.visible(visibility)) continue;
		const title = entry.title(t);
		const subtitle = entry.subtitle(t);
		const sectionLabel = forkSettingsSectionLabel(entry.section, t, visibility.mac);
		const haystack = `${title} ${subtitle} ${sectionLabel} ${entry.keywords.join(" ")}`.toLowerCase();
		if (!tokens.every((token) => haystack.includes(token))) continue;
		const list = grouped.get(entry.section) ?? [];
		list.push({
			id: entry.id,
			section: entry.section,
			title,
			subtitle,
			focus: entry.focus(t),
			value: visibility.values?.[entry.id],
			labsSubview: entry.labsSubview,
		});
		grouped.set(entry.section, list);
	}

	const groups: ForkSettingsSearchGroup[] = [];
	for (const def of FORK_SETTINGS_SECTIONS) {
		const hits = grouped.get(def.id);
		if (!hits || hits.length === 0) continue;
		groups.push({
			section: def.id,
			label: forkSettingsSectionLabel(def.id, t, visibility.mac),
			icon: def.icon,
			hits,
		});
	}
	return groups;
}
