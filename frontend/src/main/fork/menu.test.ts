// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	buildLinuxAppMenuTemplate,
	buildMacAppMenuTemplate,
	buildWindowsAppMenuTemplate,
	coerceAppMenuAvailability,
} from "../menu";
import {
	APP_MENU_ACTION_CHANNEL,
	APP_SHORTCUT_CHANNEL,
	OPEN_SETTINGS_SHORTCUT_CHANNEL,
} from "../../shared/shortcuts";
import {
	FORK_MENU_COMMAND_IDS,
	applyForkAppMenuAvailability,
	buildForkLinuxAppMenuTemplate,
	buildForkMacAppMenuTemplate,
	buildForkWindowsAppMenuTemplate,
	createForkAppMenuCommands,
	isForkMenuActionId,
	type ForkAppMenuAvailability,
	type ForkAppMenuCommands,
	type ForkMenuCommandId,
} from "./menu";

type MenuItem = ReturnType<typeof buildForkMacAppMenuTemplate>[number];
type SubmenuItem = NonNullable<Extract<MenuItem["submenu"], readonly unknown[]>>[number];

function submenuBy(template: MenuItem[], match: (item: MenuItem) => boolean): readonly SubmenuItem[] {
	const menu = template.find(match);
	if (!menu || !Array.isArray(menu.submenu)) throw new Error("Submenu not found");
	return menu.submenu;
}

function makeCommands(overrides: Partial<ForkAppMenuCommands> = {}): ForkAppMenuCommands {
	const accelerators: Partial<Record<ForkMenuCommandId, string>> = {
		"open-settings": "Command+,",
		"new-session": "Command+N",
		"new-shell-terminal": "Command+T",
		"open-in-editor": "Command+O",
		"archive-session": "Shift+Command+A",
		"toggle-sidebar": "Command+B",
		"toggle-inspector": "Shift+Command+B",
		"history-back": "Command+[",
		"history-forward": "Command+]",
		"go-home": "Shift+Command+0",
		"go-needs-you": "Shift+Command+J",
		"go-plans": "Shift+Command+L",
		"project-tab-board": "Alt+Command+1",
		"project-tab-map": "Alt+Command+2",
		"project-tab-studio": "Alt+Command+3",
		"open-orchestrator": "Shift+Command+O",
		"next-attention-session": "Alt+Shift+Command+Down",
	};
	return {
		accelerator: (id) => accelerators[id],
		isEnabled: (id) => id !== "history-forward",
		run: vi.fn(),
		...overrides,
	};
}

describe("Builder HQ desktop menu bar parity", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it("builds the macOS Builder HQ menu bar matching the Go, File, View, and App menu specification", () => {
		vi.stubEnv("VITE_AO_SHELL", "1");
		const onQuit = vi.fn();
		const onReload = vi.fn();
		const commands = makeCommands();
		const template = buildMacAppMenuTemplate(
			() => undefined,
			{ appName: "Builder HQ", onQuit },
			{ commands, onReload },
		);

		const topLevelOrder = template.map((item) => item.label ?? item.role);
		expect(topLevelOrder).toEqual(["appMenu", "fileMenu", "editMenu", "View", "Go", "windowMenu"]);

		const appSub = submenuBy(template, (item) => item.role === "appMenu");
		expect(appSub).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ role: "about", label: "About Builder HQ" }),
				expect.objectContaining({ id: "open-settings", label: "Settings…", accelerator: "Command+," }),
				expect.objectContaining({ role: "hide", label: "Hide Builder HQ" }),
				expect.objectContaining({ label: "Quit Builder HQ", accelerator: "Command+Q" }),
			]),
		);

		const fileSub = submenuBy(template, (item) => item.role === "fileMenu");
		expect(fileSub.filter((i) => i.id).map((i) => [i.id, i.label, i.accelerator])).toEqual([
			["new-session", "New session", "Command+N"],
			["new-project", "New project", undefined],
			["new-shell-terminal", "New terminal", "Command+T"],
			["open-in-editor", "Open in editor", "Command+O"],
			["open-in-file-manager", "Open in Finder", undefined],
			["archive-session", "Archive session", "Shift+Command+A"],
		]);
		expect(fileSub).toContainEqual(expect.objectContaining({ role: "close", accelerator: "Shift+Command+W" }));

		const viewSub = submenuBy(template, (item) => item.label === "View");
		expect(viewSub.slice(0, 2).map((i) => [i.id, i.label, i.accelerator])).toEqual([
			["toggle-sidebar", "Toggle sidebar", "Command+B"],
			["toggle-inspector", "Toggle details panel", "Shift+Command+B"],
		]);
		const reloadItem = viewSub.find((i) => i.label === "Reload page preview");
		const forceReloadItem = viewSub.find((i) => i.label === "Force reload page preview");
		expect(reloadItem).toMatchObject({ accelerator: "Command+R" });
		expect(forceReloadItem).toMatchObject({ accelerator: "Shift+Command+R" });
		reloadItem?.click?.(undefined as never, undefined as never, {} as never);
		forceReloadItem?.click?.(undefined as never, undefined as never, {} as never);
		expect(onReload.mock.calls).toEqual([[false], [true]]);

		const goSub = submenuBy(template, (item) => item.label === "Go");
		expect(
			goSub.map((item) => (item.type === "separator" ? "sep" : [item.id, item.label, item.accelerator, item.enabled])),
		).toEqual([
			["history-back", "Back", "Command+[", true],
			["history-forward", "Forward", "Command+]", false],
			"sep",
			["go-home", "Home", "Shift+Command+0", true],
			["go-needs-you", "Needs you", "Shift+Command+J", true],
			["go-plans", "Plans", "Shift+Command+L", true],
			"sep",
			["project-tab-board", "Board", "Alt+Command+1", true],
			["project-tab-map", "Map", "Alt+Command+2", true],
			["project-tab-studio", "Studio", "Alt+Command+3", true],
			["open-orchestrator", "Lead chat", "Shift+Command+O", true],
			"sep",
			["next-attention-session", "Next session needing you", "Alt+Shift+Command+Down", true],
			"sep",
			["toggle-notifications", "Notifications", undefined, true],
		]);

		const needsYouItem = goSub.find((i) => i.id === "go-needs-you");
		needsYouItem?.click?.(undefined as never, undefined as never, { triggeredByAccelerator: false } as never);
		expect(commands.run).toHaveBeenCalledWith("go-needs-you", false);

		const allLabels = template
			.flatMap((menu) => (Array.isArray(menu.submenu) ? menu.submenu.map((item) => item.label ?? "") : []))
			.join("\n");
		expect(allLabels).not.toMatch(/\b(New Task|Toggle Inspector|Orchestrator|Reload Browser)\b/);
	});

	it("gives Windows and Linux the same File and Go menus under VITE_AO_SHELL=1 with non-mac accelerators", () => {
		vi.stubEnv("VITE_AO_SHELL", "1");
		const onToggleDevTools = vi.fn();
		const onReload = vi.fn();

		for (const build of [buildWindowsAppMenuTemplate, buildLinuxAppMenuTemplate, buildForkWindowsAppMenuTemplate, buildForkLinuxAppMenuTemplate]) {
			const template = build(onToggleDevTools, { onReload });
			expect(template.map((item) => item.label)).toEqual(["File", "Edit", "View", "Go", "Window"]);

			const fileSub = submenuBy(template, (item) => item.label === "File");
			expect(fileSub.filter((i) => i.id).map((i) => [i.id, i.label, i.accelerator])).toEqual([
				["new-session", "New session", "Control+Shift+N"],
				["new-project", "New project", undefined],
				["new-shell-terminal", "New terminal", "Control+T"],
				["open-in-editor", "Open in editor", "Control+Shift+O"],
				["archive-session", "Archive session", "Control+Shift+A"],
				["open-settings", "Settings…", "Control+,"],
			]);

			const goSub = submenuBy(template, (item) => item.label === "Go");
			expect(goSub.filter((i) => i.id).map((i) => [i.id, i.label, i.accelerator])).toEqual([
				["history-back", "Back", "Alt+Left"],
				["history-forward", "Forward", "Alt+Right"],
				["go-home", "Home", "Control+Shift+0"],
				["go-needs-you", "Needs you", "Control+Shift+J"],
				["go-plans", "Plans", "Control+Alt+Shift+L"],
				["project-tab-board", "Board", "Alt+1"],
				["project-tab-map", "Map", "Alt+2"],
				["project-tab-studio", "Studio", "Alt+3"],
				["open-orchestrator", "Lead chat", "Control+Shift+G"],
				["next-attention-session", "Next session needing you", "Control+Alt+Shift+Down"],
				["toggle-notifications", "Notifications", undefined],
			]);

			const viewSub = submenuBy(template, (item) => item.label === "View");
			expect(viewSub.find((i) => i.label === "Reload page preview")).toMatchObject({ accelerator: "Ctrl+R" });
			expect(viewSub.find((i) => i.id === "toggle-inspector")).toMatchObject({ label: "Toggle details panel" });
			expect(viewSub).toContainEqual(expect.objectContaining({ accelerator: "Ctrl+=", role: "zoomIn" }));
			expect(viewSub).toContainEqual(expect.objectContaining({ accelerator: "Ctrl+-", role: "zoomOut" }));
		}
	});

	it("coerces all fork menu availability flags under VITE_AO_SHELL=1 and preserves upstream menus when shell is off", () => {
		vi.stubEnv("VITE_AO_SHELL", "1");
		const availability = coerceAppMenuAvailability({
			"go-home": true,
			"go-needs-you": true,
			"project-tab-board": "yes",
			"new-project": true,
			bogus: true,
		}) as Record<string, boolean>;

		for (const id of FORK_MENU_COMMAND_IDS) {
			expect(typeof availability[id]).toBe("boolean");
		}
		expect(availability["go-home"]).toBe(true);
		expect(availability["go-needs-you"]).toBe(true);
		expect(availability["project-tab-board"]).toBe(false);
		expect(availability["new-project"]).toBe(true);
		expect(availability).not.toHaveProperty("bogus");

		vi.stubEnv("VITE_AO_SHELL", "0");
		const macOff = buildMacAppMenuTemplate(() => undefined, { appName: "Agent Orchestrator", onQuit: vi.fn() });
		expect(macOff.some((item) => item.label === "Go")).toBe(false);
		const appOff = submenuBy(macOff, (item) => item.role === "appMenu");
		expect(appOff.some((item) => item.id === "open-settings")).toBe(false);

		for (const template of [buildWindowsAppMenuTemplate(), buildLinuxAppMenuTemplate()]) {
			expect(template.map((item) => item.label)).toEqual(["Edit", "View", "Window"]);
		}
	});

	it("dispatches fork menu commands over shortcut and action IPC channels with platform accelerators and availability gating", () => {
		const send = vi.fn();
		let availability: ForkAppMenuAvailability = {
			"open-settings": true,
			"new-project": true,
			"go-home": true,
			"go-needs-you": true,
			"go-plans": true,
			"project-tab-board": true,
			"project-tab-map": false,
			"project-tab-studio": true,
			"next-attention-session": true,
			"toggle-notifications": true,
		};
		const canRunAccelerator = vi.fn(() => true);

		const macCommands = createForkAppMenuCommands({
			isMac: true,
			getAvailability: () => availability,
			getKeybindingOverrides: () => ({}),
			canRunAccelerator,
			getShell: () => ({ isDestroyed: () => false, send }),
		});
		const winCommands = createForkAppMenuCommands({
			isMac: false,
			getAvailability: () => availability,
			getKeybindingOverrides: () => ({}),
			canRunAccelerator,
			getShell: () => ({ isDestroyed: () => false, send }),
		});

		expect(isForkMenuActionId("new-project")).toBe(true);
		expect(isForkMenuActionId("toggle-notifications")).toBe(true);
		expect(isForkMenuActionId("open-in-file-manager")).toBe(true);
		expect(isForkMenuActionId("go-home")).toBe(false);

		expect(macCommands.accelerator("new-project")).toBeUndefined();
		expect(macCommands.accelerator("go-home")).toBe("Shift+Command+0");
		expect(winCommands.accelerator("go-home")).toBe("Control+Shift+0");
		expect(macCommands.accelerator("project-tab-board")).toBe("Alt+Command+1");
		expect(winCommands.accelerator("project-tab-board")).toBe("Alt+1");

		macCommands.run("new-project", false);
		expect(send).toHaveBeenLastCalledWith(APP_MENU_ACTION_CHANNEL, "new-project");

		macCommands.run("open-settings", false);
		expect(send).toHaveBeenLastCalledWith(OPEN_SETTINGS_SHORTCUT_CHANNEL);

		macCommands.run("go-needs-you", false);
		expect(send).toHaveBeenLastCalledWith(APP_SHORTCUT_CHANNEL, { id: "go-needs-you" });

		macCommands.run("project-tab-board", false);
		expect(send).toHaveBeenLastCalledWith(APP_SHORTCUT_CHANNEL, { id: "project-tab-board" });

		send.mockClear();
		macCommands.run("project-tab-map", false);
		expect(send).not.toHaveBeenCalled();

		canRunAccelerator.mockReturnValue(false);
		macCommands.run("go-home", true);
		expect(send).not.toHaveBeenCalled();
		macCommands.run("go-home", false);
		expect(send).toHaveBeenCalledWith(APP_SHORTCUT_CHANNEL, { id: "go-home" });

		const menuItems = new Map(FORK_MENU_COMMAND_IDS.map((id) => [id, { enabled: false }]));
		const fakeMenu = { getMenuItemById: (id: string) => menuItems.get(id as ForkMenuCommandId) ?? null };
		availability = {
			"go-home": true,
			"go-needs-you": true,
			"project-tab-board": false,
			"new-project": true,
		};
		applyForkAppMenuAvailability(fakeMenu, availability);
		expect(menuItems.get("go-home")?.enabled).toBe(true);
		expect(menuItems.get("go-needs-you")?.enabled).toBe(true);
		expect(menuItems.get("new-project")?.enabled).toBe(true);
		expect(menuItems.get("project-tab-board")?.enabled).toBe(false);
		expect(menuItems.get("project-tab-studio")?.enabled).toBe(false);
	});
});
