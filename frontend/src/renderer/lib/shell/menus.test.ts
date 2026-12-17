// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
	buildCrewSessionMenuModel,
	buildProjectMenuModel,
	buildSessionMenuModel,
	flattenMenuActions,
} from "./menus";

describe("buildProjectMenuModel", () => {
	it("returns every project menu row in order with accelerators and archive count", () => {
		const handlers = {
			onNewSession: vi.fn(),
			onOpenLeadChat: vi.fn(),
			onOpenBoard: vi.fn(),
			onOpenMap: vi.fn(),
			onOpenStudio: vi.fn(),
			onOpenCrew: vi.fn(),
			onOpenArchive: vi.fn(),
			onCopyPath: vi.fn(),
			onTogglePin: vi.fn(),
			onOpenSettings: vi.fn(),
			onRemoveProject: vi.fn(),
		};
		const items = buildProjectMenuModel({
			pinned: false,
			archivedCount: 3,
			canCrew: true,
			hasPath: true,
			...handlers,
		});

		expect(items.map((item) => item.id)).toEqual([
			"project-new-session",
			"project-open-lead",
			"project-board",
			"project-map",
			"project-studio",
			"project-crew",
			"project-archive",
			"project-nav-sep",
			"project-copy-path",
			"project-pin",
			"project-settings",
			"project-danger-sep",
			"project-remove",
		]);

		const byId = new Map(items.map((item) => [item.id, item]));
		expect(byId.get("project-new-session")).toMatchObject({
			labelKey: "shell.menu.project.newSession",
			accelerator: "n",
			enabled: true,
		});
		expect(byId.get("project-open-lead")).toMatchObject({
			labelKey: "shell.menu.project.openLeadChat",
			accelerator: "o",
			enabled: true,
		});
		expect(byId.get("project-board")).toMatchObject({
			labelKey: "shell.menu.project.board",
			accelerator: "b",
			enabled: true,
		});
		expect(byId.get("project-map")).toMatchObject({
			labelKey: "shell.menu.project.map",
			accelerator: "m",
			enabled: true,
		});
		expect(byId.get("project-studio")).toMatchObject({
			labelKey: "shell.menu.project.studio",
			accelerator: "s",
			enabled: true,
		});
		expect(byId.get("project-crew")).toMatchObject({
			labelKey: "shell.menu.project.crew",
			accelerator: "r",
			enabled: true,
		});
		expect(byId.get("project-archive")).toMatchObject({
			labelKey: "shell.menu.project.archive",
			count: 3,
			enabled: true,
		});
		expect(byId.get("project-pin")).toMatchObject({
			labelKey: "shell.menu.project.pinToTop",
			icon: "pin",
		});
		expect(byId.get("project-settings")).toMatchObject({
			labelKey: "shell.menu.project.settings",
			accelerator: ",",
			enabled: true,
		});
		const removeItem = byId.get("project-remove");
		expect(removeItem).toMatchObject({
			labelKey: "shell.menu.project.remove",
			destructive: true,
			enabled: true,
		});
		expect(removeItem?.kind === "item" ? removeItem.accelerator : undefined).toBeUndefined();
	});

	it("greys out local-only tabs and missing path instead of hiding them, and flips Pin to Unpin", () => {
		const items = buildProjectMenuModel({
			pinned: true,
			archivedCount: 0,
			canCrew: false,
			hasPath: false,
			onNewSession: vi.fn(),
			onOpenLeadChat: vi.fn(),
			onOpenBoard: vi.fn(),
			onOpenMap: vi.fn(),
			onOpenStudio: vi.fn(),
			onOpenCrew: vi.fn(),
			onOpenArchive: vi.fn(),
			onCopyPath: vi.fn(),
			onTogglePin: vi.fn(),
			onOpenSettings: vi.fn(),
			onRemoveProject: vi.fn(),
		});

		const byId = new Map(items.map((item) => [item.id, item]));
		for (const id of ["project-map", "project-studio", "project-crew"]) {
			expect(byId.get(id)).toMatchObject({
				enabled: false,
				disabledReasonKey: "shell.menu.project.localOnly",
				action: undefined,
			});
		}
		expect(byId.get("project-archive")).toMatchObject({ count: undefined });
		expect(byId.get("project-copy-path")).toMatchObject({ enabled: false, action: undefined });
		expect(byId.get("project-pin")).toMatchObject({
			labelKey: "shell.menu.project.unpin",
			icon: "pin-off",
		});
	});
});

describe("buildSessionMenuModel", () => {
	it("returns every session menu row in order with keybinding ids and PR hint", () => {
		const items = buildSessionMenuModel({
			isCurrentSession: false,
			isPinned: false,
			prNumber: 142,
			canRename: true,
			canPin: true,
			canFork: true,
			hasOpenIn: true,
			hasPullRequest: true,
			hasBranch: true,
			hasLink: true,
			hasPath: true,
			canArchive: true,
			onOpen: vi.fn(),
			onRename: vi.fn(),
			onTogglePin: vi.fn(),
			onFork: vi.fn(),
			onOpenPullRequest: vi.fn(),
			onCopyBranchName: vi.fn(),
			onCopyLink: vi.fn(),
			onCopyPath: vi.fn(),
			onArchive: vi.fn(),
		});

		expect(items.map((item) => item.id)).toEqual([
			"session-open",
			"session-rename",
			"session-pin",
			"session-fork",
			"session-open-in",
			"session-open-pr",
			"session-copy-sep",
			"session-copy-branch",
			"session-copy-link",
			"session-copy-path",
			"session-archive-sep",
			"session-archive",
		]);

		const byId = new Map(items.map((item) => [item.id, item]));
		expect(byId.get("session-open")).toMatchObject({
			labelKey: "shell.menu.session.open",
			hint: "↵",
			enabled: true,
		});
		expect(byId.get("session-open-in")).toMatchObject({
			kind: "submenu",
			labelKey: "shell.menu.session.openIn",
			enabled: true,
		});
		expect(byId.get("session-open-pr")).toMatchObject({
			labelKey: "shell.menu.session.openPullRequest",
			hint: "#142",
			enabled: true,
		});
		expect(byId.get("session-copy-path")).toMatchObject({
			labelKey: "shell.menu.session.copyPath",
			shortcutId: "copy-session-path",
			enabled: true,
		});
		expect(byId.get("session-archive")).toMatchObject({
			labelKey: "shell.menu.session.archive",
			shortcutId: "archive-session",
			enabled: true,
		});
	});

	it("greys out unavailable actions and surfaces disabled reasons without hiding rows", () => {
		const items = buildSessionMenuModel({
			isCurrentSession: true,
			isPinned: true,
			canRename: false,
			canPin: true,
			canFork: false,
			forkDisabledReason: "Wait for the agent to finish.",
			hasOpenIn: false,
			openInPending: true,
			hasPullRequest: false,
			hasBranch: false,
			hasLink: false,
			hasPath: false,
			canArchive: false,
			onOpen: vi.fn(),
			onTogglePin: vi.fn(),
		});

		expect(items).toHaveLength(12);
		const byId = new Map(items.map((item) => [item.id, item]));
		expect(byId.get("session-open")).toMatchObject({
			enabled: false,
			hint: undefined,
			disabledReasonKey: "shell.menu.session.alreadyOpen",
			action: undefined,
		});
		expect(byId.get("session-pin")).toMatchObject({
			labelKey: "shell.menu.session.unpin",
			icon: "pin-off",
			enabled: true,
		});
		expect(byId.get("session-fork")).toMatchObject({
			enabled: false,
			disabledReason: "Wait for the agent to finish.",
		});
		expect(byId.get("session-open-in")).toMatchObject({
			enabled: false,
			disabledReasonKey: "shell.menu.session.preparingSession",
		});
		expect(byId.get("session-open-pr")).toMatchObject({
			enabled: false,
			hint: undefined,
			disabledReasonKey: "shell.menu.session.noPullRequest",
		});
		expect(byId.get("session-copy-branch")).toMatchObject({ enabled: false });
		expect(byId.get("session-copy-link")).toMatchObject({ enabled: false });
		expect(byId.get("session-copy-path")).toMatchObject({ enabled: false });
		expect(byId.get("session-archive")).toMatchObject({ enabled: false });
	});
});

describe("buildCrewSessionMenuModel", () => {
	it("omits Archive while the crew session is still running and disables Open when already open", () => {
		const items = buildCrewSessionMenuModel({
			isCurrentCrewSession: true,
			isFinished: false,
			onOpenSession: vi.fn(),
			onOpenCrewTab: vi.fn(),
			onRename: vi.fn(),
			onArchive: vi.fn(),
		});

		expect(items.map((item) => item.id)).toEqual([
			"crew-open-session",
			"crew-open-tab",
			"crew-rename",
		]);
		expect(items[0]).toMatchObject({
			labelKey: "shell.menu.crew.openSession",
			enabled: false,
			hint: undefined,
			disabledReasonKey: "shell.menu.crew.alreadyOpen",
		});
	});

	it("includes Archive after a separator once the crew session is finished", () => {
		const items = buildCrewSessionMenuModel({
			isCurrentCrewSession: false,
			isFinished: true,
			onOpenSession: vi.fn(),
			onOpenCrewTab: vi.fn(),
			onRename: vi.fn(),
			onArchive: vi.fn(),
		});

		expect(items.map((item) => item.id)).toEqual([
			"crew-open-session",
			"crew-open-tab",
			"crew-rename",
			"crew-archive-sep",
			"crew-archive",
		]);
		expect(items[0]).toMatchObject({ enabled: true, hint: "↵" });
		expect(items[1]).toMatchObject({ labelKey: "shell.menu.crew.crewTab", enabled: true });
		expect(items[4]).toMatchObject({ labelKey: "shell.menu.crew.archive", enabled: true });
	});
});

describe("flattenMenuActions", () => {
	it("keeps only enabled action items with callbacks", () => {
		const items = buildProjectMenuModel({
			pinned: false,
			archivedCount: 0,
			canCrew: false,
			hasPath: false,
			onNewSession: vi.fn(),
			onOpenBoard: vi.fn(),
		});

		expect(flattenMenuActions(items).map((item) => item.id)).toEqual([
			"project-new-session",
			"project-board",
		]);
	});
});
