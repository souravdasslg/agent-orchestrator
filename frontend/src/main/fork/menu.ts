import type { MenuItemConstructorOptions } from "electron";
import {
	APP_MENU_ACTION_CHANNEL,
	APP_MENU_COMMAND_IDS,
	defaultShortcutBindings,
	effectiveShortcutBindings,
	shortcutBindingAccelerator,
	type AppShortcutId,
	type KeybindingOverrides,
} from "../../shared/shortcuts";
import { FORK_EXTRA_MENU_COMMAND_IDS, isForkMenuActionId } from "../../shared/fork-shortcuts";
import { appShortcutDelivery } from "../app-shortcuts";
import type { AppMenuCommands, AppMenuOptions } from "../menu";

export { FORK_EXTRA_MENU_COMMAND_IDS, isForkMenuActionId };

export const FORK_MENU_COMMAND_IDS = [
	...APP_MENU_COMMAND_IDS,
	...FORK_EXTRA_MENU_COMMAND_IDS,
] as const;

export type ForkMenuCommandId = (typeof FORK_MENU_COMMAND_IDS)[number];
export type ForkAppMenuAvailability = Partial<Record<ForkMenuCommandId, boolean>>;

export type ForkAppMenuCommands = {
	accelerator: (id: ForkMenuCommandId) => string | undefined;
	isEnabled: (id: ForkMenuCommandId) => boolean;
	run: (id: ForkMenuCommandId, triggeredByAccelerator: boolean) => void;
};

type MenuCommandsLike = AppMenuCommands | ForkAppMenuCommands;

type MenuTargetShell = {
	isDestroyed: () => boolean;
	send: (channel: string, ...args: unknown[]) => void;
};

export interface ForkAppMenuCommandDeps {
	isMac: boolean;
	getAvailability: () => ForkAppMenuAvailability;
	getKeybindingOverrides: () => KeybindingOverrides;
	canRunAccelerator: (id: AppShortcutId) => boolean;
	getShell: () => MenuTargetShell | undefined;
}

export function createForkAppMenuCommands(deps: ForkAppMenuCommandDeps): ForkAppMenuCommands {
	return {
		accelerator: (id) => {
			if (isForkMenuActionId(id)) return undefined;
			const binding = effectiveShortcutBindings(id as AppShortcutId, deps.isMac, deps.getKeybindingOverrides())[0];
			return binding ? shortcutBindingAccelerator(binding) : undefined;
		},
		isEnabled: (id) => deps.getAvailability()[id] === true,
		run: (id, triggeredByAccelerator) => {
			const shell = deps.getShell();
			if (!shell || shell.isDestroyed() || deps.getAvailability()[id] !== true) return;
			if (isForkMenuActionId(id)) {
				shell.send(APP_MENU_ACTION_CHANNEL, id);
				return;
			}
			const shortcutId = id as AppShortcutId;
			if (triggeredByAccelerator && !deps.canRunAccelerator(shortcutId)) return;
			const { channel, payload } = appShortcutDelivery(shortcutId);
			shell.send(channel, ...payload);
		},
	};
}

export function applyForkAppMenuAvailability(
	menu: { getMenuItemById: (id: string) => { enabled: boolean } | null | undefined } | null | undefined,
	next: ForkAppMenuAvailability,
): void {
	for (const id of FORK_MENU_COMMAND_IDS) {
		const item = menu?.getMenuItemById(id);
		if (item) item.enabled = next[id] === true;
	}
}

export function isMainShellEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
	return env.VITE_AO_SHELL === "1";
}

export function coerceForkAppMenuAvailability(raw: unknown): ForkAppMenuAvailability {
	const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
	return Object.fromEntries(FORK_MENU_COMMAND_IDS.map((id) => [id, source[id] === true]));
}

function defaultAcceleratorFor(id: ForkMenuCommandId, isMac: boolean): string | undefined {
	if (isForkMenuActionId(id)) return undefined;
	const first = defaultShortcutBindings(id as AppShortcutId, isMac)[0];
	return first ? shortcutBindingAccelerator(first) : undefined;
}

function forkCommandItem(
	commands: MenuCommandsLike | undefined,
	id: ForkMenuCommandId,
	label: string,
	isMac: boolean,
): MenuItemConstructorOptions {
	if (!commands) {
		const accelerator = defaultAcceleratorFor(id, isMac);
		return {
			id,
			label,
			enabled: false,
			...(accelerator ? { accelerator } : {}),
		};
	}
	const accelerator = (commands.accelerator as (id: ForkMenuCommandId) => string | undefined)(id);
	return {
		id,
		label,
		enabled: (commands.isEnabled as (id: ForkMenuCommandId) => boolean)(id),
		...(accelerator ? { accelerator } : {}),
		click: (_item, _window, event) =>
			(commands.run as (id: ForkMenuCommandId, triggeredByAccelerator: boolean) => void)(
				id,
				event?.triggeredByAccelerator === true,
			),
	};
}

function forkReloadItems(options: AppMenuOptions, isMac: boolean): MenuItemConstructorOptions[] {
	if (options.allowShellDebugging) return [{ role: "reload" }, { role: "forceReload" }];
	const onReload = options.onReload;
	if (!onReload) return [];
	return [
		{
			label: "Reload page preview",
			accelerator: isMac ? "Command+R" : "Ctrl+R",
			click: () => onReload(false),
		},
		{
			label: "Force reload page preview",
			accelerator: isMac ? "Shift+Command+R" : "Ctrl+Shift+R",
			click: () => onReload(true),
		},
	];
}

function forkFileCommandItems(
	commands: MenuCommandsLike | undefined,
	isMac: boolean,
): MenuItemConstructorOptions[] {
	return [
		forkCommandItem(commands, "new-session", "New session", isMac),
		forkCommandItem(commands, "new-project", "New project", isMac),
		forkCommandItem(commands, "new-shell-terminal", "New terminal", isMac),
		{ type: "separator" },
		forkCommandItem(commands, "open-in-editor", "Open in editor", isMac),
		...(isMac ? [forkCommandItem(commands, "open-in-file-manager", "Open in Finder", isMac)] : []),
		{ type: "separator" },
		forkCommandItem(commands, "archive-session", "Archive session", isMac),
		{ type: "separator" },
	];
}

function forkViewCommandItems(
	commands: MenuCommandsLike | undefined,
	isMac: boolean,
): MenuItemConstructorOptions[] {
	return [
		forkCommandItem(commands, "toggle-sidebar", "Toggle sidebar", isMac),
		forkCommandItem(commands, "toggle-inspector", "Toggle details panel", isMac),
		{ type: "separator" },
	];
}

function forkGoMenu(
	commands: MenuCommandsLike | undefined,
	isMac: boolean,
): MenuItemConstructorOptions {
	return {
		label: "Go",
		submenu: [
			forkCommandItem(commands, "history-back", "Back", isMac),
			forkCommandItem(commands, "history-forward", "Forward", isMac),
			{ type: "separator" },
			forkCommandItem(commands, "go-home", "Home", isMac),
			forkCommandItem(commands, "go-needs-you", "Needs you", isMac),
			forkCommandItem(commands, "go-plans", "Plans", isMac),
			{ type: "separator" },
			forkCommandItem(commands, "project-tab-board", "Board", isMac),
			forkCommandItem(commands, "project-tab-map", "Map", isMac),
			forkCommandItem(commands, "project-tab-studio", "Studio", isMac),
			forkCommandItem(commands, "open-orchestrator", "Lead chat", isMac),
			{ type: "separator" },
			forkCommandItem(commands, "next-attention-session", "Next session needing you", isMac),
			{ type: "separator" },
			forkCommandItem(commands, "toggle-notifications", "Notifications", isMac),
		],
	};
}

export function buildForkMacAppMenuTemplate(
	onToggleDevTools: () => void,
	quit: { appName: string; onQuit: (fromShortcut: boolean) => void },
	options: AppMenuOptions = {},
): MenuItemConstructorOptions[] {
	const commands = options.commands;
	return [
		{
			role: "appMenu",
			submenu: [
				{ role: "about", label: `About ${quit.appName}` },
				{ type: "separator" },
				forkCommandItem(commands, "open-settings", "Settings…", true),
				{ type: "separator" },
				{ role: "services" },
				{ type: "separator" },
				{ role: "hide", label: `Hide ${quit.appName}` },
				{ role: "hideOthers" },
				{ role: "unhide" },
				{ type: "separator" },
				{
					label: `Quit ${quit.appName}`,
					accelerator: "Command+Q",
					click: (_item, _window, event) => quit.onQuit(event.triggeredByAccelerator === true),
				},
			],
		},
		{
			role: "fileMenu",
			submenu: [
				...forkFileCommandItems(commands, true),
				{
					role: "close",
					accelerator: "Shift+Command+W",
				},
				{ role: "pasteAndMatchStyle", accelerator: "Shift+Command+V", visible: false },
			],
		},
		{ role: "editMenu" },
		{
			label: "View",
			submenu: [
				...forkViewCommandItems(commands, true),
				...forkReloadItems(options, true),
				{
					label: options.allowShellDebugging ? "Toggle Developer Tools" : "Toggle Browser Developer Tools",
					accelerator: "Alt+Command+I",
					click: onToggleDevTools,
				},
				{ type: "separator" },
				{ role: "resetZoom" },
				{ role: "zoomIn" },
				{ role: "zoomOut" },
				{ type: "separator" },
				{ role: "togglefullscreen" },
			],
		},
		forkGoMenu(commands, true),
		{ role: "windowMenu" },
	];
}

export function buildForkWindowsAppMenuTemplate(
	onToggleDevTools?: () => void,
	options: AppMenuOptions = {},
): MenuItemConstructorOptions[] {
	const commands = options.commands;
	const devtoolsItems: MenuItemConstructorOptions[] = onToggleDevTools
		? [
				{
					label: options.allowShellDebugging ? "Toggle DevTools" : "Toggle Browser Developer Tools",
					accelerator: "Ctrl+Shift+I",
					click: onToggleDevTools,
				},
			]
		: [];
	return [
		{
			label: "File",
			submenu: [
				...forkFileCommandItems(commands, false),
				forkCommandItem(commands, "open-settings", "Settings…", false),
				{ type: "separator" },
				{ role: "close" },
			],
		},
		{
			label: "Edit",
			submenu: [
				{ role: "undo" },
				{ role: "redo" },
				{ type: "separator" },
				{ role: "cut" },
				{ role: "copy" },
				{ role: "paste" },
				{ role: "selectAll" },
			],
		},
		{
			label: "View",
			submenu: [
				...forkViewCommandItems(commands, false),
				...forkReloadItems(options, false),
				...devtoolsItems,
				{ type: "separator" },
				{ role: "resetZoom" },
				{ accelerator: "Ctrl+=", role: "zoomIn" },
				{ accelerator: "Ctrl+Plus", acceleratorWorksWhenHidden: true, role: "zoomIn", visible: false },
				{ accelerator: "Ctrl+-", role: "zoomOut" },
				{ type: "separator" },
				{ role: "togglefullscreen" },
			],
		},
		forkGoMenu(commands, false),
		{
			label: "Window",
			submenu: [{ role: "minimize" }, { role: "close" }],
		},
	];
}

export function buildForkLinuxAppMenuTemplate(
	onToggleDevTools?: () => void,
	options: AppMenuOptions = {},
): MenuItemConstructorOptions[] {
	return buildForkWindowsAppMenuTemplate(onToggleDevTools, options);
}
