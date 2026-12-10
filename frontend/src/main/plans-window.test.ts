// @vitest-environment node
// Fork addition (Plans). Tests the single pop-out Plans window lifecycle in main:
// one window at most, Keep on top, Dock back, openTarget relay, and sender trust.

import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createPlansIpcGuard,
	createPlansWindowAoBridge,
	PLANS_POPOUT_INVOKE_ALLOWLIST,
	PLANS_POPOUT_LISTEN_ALLOWLIST,
} from "../preload/plans-ipc-allowlist";
import {
	NO_PLANS_WINDOW,
	PLANS_CHANGED_CHANNEL,
	PLANS_DOCK_BACK_CHANNEL,
	PLANS_DOCKED_BACK_CHANNEL,
	PLANS_OPEN_TARGET_CHANNEL,
	PLANS_POP_OUT_CHANNEL,
	PLANS_SET_KEEP_ON_TOP_CHANNEL,
	PLANS_SHOW_TARGET_CHANNEL,
	PLANS_STATE_CHANNEL,
} from "../shared/plans-window";

const electron = vi.hoisted(() => ({
	create: (_options: Record<string, unknown>): unknown => undefined,
	openExternal: vi.fn(() => Promise.resolve()),
}));
vi.mock("electron", () => ({
	BrowserWindow: function BrowserWindow(options: Record<string, unknown>) {
		return electron.create(options);
	},
	shell: { openExternal: electron.openExternal },
}));

class FakeContents extends EventEmitter {
	destroyed = false;
	url = "";
	readonly send = vi.fn();
	readonly loadURL = vi.fn((url: string) => {
		this.url = url;
		return Promise.resolve();
	});
	constructor(readonly id: number) {
		super();
	}
	getURL() {
		return this.url;
	}
	setWindowOpenHandler() {}
	isDestroyed() {
		return this.destroyed;
	}
}

class FakeWindow extends EventEmitter {
	destroyed = false;
	minimized = false;
	alwaysOnTop = false;
	bounds = { x: 100, y: 100, width: 1240, height: 820 };
	readonly show = vi.fn();
	readonly focus = vi.fn();
	readonly restore = vi.fn();
	readonly removeMenu = vi.fn();
	readonly setAlwaysOnTop = vi.fn((on: boolean) => {
		this.alwaysOnTop = on;
	});
	readonly webContents: FakeContents;
	constructor(id: number) {
		super();
		this.webContents = new FakeContents(id);
	}
	isDestroyed() {
		return this.destroyed;
	}
	isMinimized() {
		return this.minimized;
	}
	isMaximized() {
		return false;
	}
	isFullScreen() {
		return false;
	}
	getBounds() {
		return this.bounds;
	}
	getNormalBounds() {
		return this.bounds;
	}
	close() {
		this.emit("close");
		this.destroyed = true;
		this.webContents.destroyed = true;
		this.emit("closed");
	}
}

import { registerPlansWindow } from "./plans-window";

describe("registerPlansWindow", () => {
	let stateDir: string;

	beforeEach(() => {
		stateDir = mkdtempSync(path.join(os.tmpdir(), "ao-plans-win-"));
	});

	afterEach(() => {
		rmSync(stateDir, { recursive: true, force: true });
	});

	it("opens at most one window, toggles Keep on top, relays targets, and docks back", async () => {
		const mainWin = new FakeWindow(1);
		const mainShell = mainWin.webContents;
		const focusMainWindow = vi.fn();
		const created: FakeWindow[] = [];
		electron.create = () => {
			const w = new FakeWindow(10 + created.length);
			created.push(w);
			return w;
		};

		const handlers = new Map<string, (ev: { sender: unknown }, ...args: unknown[]) => unknown>();
		const ctrl = registerPlansWindow({
			ipcMain: { handle: (ch, fn) => void handlers.set(ch, fn as never) },
			preload: "/tmp/plans-preload.js",
			rendererUrl: () => "http://127.0.0.1:5207/index.html",
			stateDir,
			displays: () => [{ workArea: { x: 0, y: 0, width: 1440, height: 900 } }],
			isDev: true,
			backgroundColor: "#141413",
			mainWindow: () => mainWin as never,
			mainShell: () => mainShell as never,
			focusMainWindow,
			isTrustedShell: (s) => s === (mainShell as unknown),
			shells: () => [mainShell as never],
			platform: "darwin",
		});

		const trustedEvent = { sender: mainShell };

		// Pop out once, then pop out again with another plan: still only ONE window.
		handlers.get(PLANS_POP_OUT_CHANNEL)!(trustedEvent, "session.dark-mode-toggle");
		expect(created).toHaveLength(1);
		expect(ctrl.state()).toEqual({ open: true, planId: "session.dark-mode-toggle", keepOnTop: false });
		expect(ctrl.isPlansWebContents(created[0].webContents as never)).toBe(true);

		handlers.get(PLANS_POP_OUT_CHANNEL)!(trustedEvent, "crew.export-csv");
		expect(created).toHaveLength(1);
		expect(ctrl.state().planId).toBe("crew.export-csv");

		// Keep on top toggles cleanly.
		const popoutEvent = { sender: created[0].webContents };
		handlers.get(PLANS_SET_KEEP_ON_TOP_CHANNEL)!(popoutEvent, true);
		expect(created[0].alwaysOnTop).toBe(true);
		expect(handlers.get(PLANS_STATE_CHANNEL)!(popoutEvent)).toEqual({
			open: true,
			planId: "crew.export-csv",
			keepOnTop: true,
		});

		// Open target relays to main shell and focuses main window.
		handlers.get(PLANS_OPEN_TARGET_CHANNEL)!(popoutEvent, {
			kind: "session",
			projectId: "ao-demo",
			sessionId: "ao-demo-1",
		});
		expect(mainShell.send).toHaveBeenCalledWith(PLANS_SHOW_TARGET_CHANNEL, {
			kind: "session",
			projectId: "ao-demo",
			sessionId: "ao-demo-1",
		});
		expect(focusMainWindow).toHaveBeenCalledTimes(1);

		// Untrusted sender is rejected.
		expect(() => handlers.get(PLANS_POP_OUT_CHANNEL)!({ sender: new FakeContents(999) }, "session.x")).toThrow();

		// Dock back closes the window and tells main shell to open Plans.
		await handlers.get(PLANS_DOCK_BACK_CHANNEL)!(popoutEvent, "crew.export-csv");
		expect(ctrl.state()).toEqual(NO_PLANS_WINDOW);
		expect(mainShell.send).toHaveBeenCalledWith(PLANS_CHANGED_CHANNEL, NO_PLANS_WINDOW);
		expect(mainShell.send).toHaveBeenCalledWith(PLANS_DOCKED_BACK_CHANNEL, "crew.export-csv");
	});

	it("exposes only the minimal Plans pop-out IPC allowlist and blocks Studio/main-only channels", async () => {
		expect([...PLANS_POPOUT_INVOKE_ALLOWLIST]).toEqual([
			"plans:popOut",
			"plans:dockBack",
			"plans:focus",
			"plans:setKeepOnTop",
			"plans:state",
			"plans:openTarget",
			"crew:getApprovalSecret",
			"daemon:getStatus",
			"uiSettings:get",
		]);
		expect([...PLANS_POPOUT_LISTEN_ALLOWLIST]).toEqual([
			"plans:changed",
			"plans:dockedBack",
			"plans:showTarget",
			"daemon:status",
		]);

		const ipc = {
			invoke: vi.fn(async () => "ok"),
			on: vi.fn(),
			removeListener: vi.fn(),
		};
		const guard = createPlansIpcGuard(ipc);
		const ao = createPlansWindowAoBridge(guard);

		await expect(ao.daemon.getStatus()).resolves.toBe("ok");
		await expect(ao.uiSettings.get()).resolves.toBe("ok");
		await expect(ao.daemon.start()).rejects.toThrow();
		await expect(guard.invoke("studio:popOut")).rejects.toThrow();
		await expect(guard.invoke("clipboard:writeText", "secret")).rejects.toThrow();
		expect(() => guard.on("studio:changed", () => {})).toThrow();
	});

	it("does not call focusMainWindow on dockBack or openTarget when the main shell is already gone", async () => {
		const mainWin = new FakeWindow(1);
		const mainShell = mainWin.webContents;
		let mainShellOpen = true;
		const focusMainWindow = vi.fn();
		const created: FakeWindow[] = [];
		electron.create = () => {
			const w = new FakeWindow(30 + created.length);
			created.push(w);
			return w;
		};

		const ctrl = registerPlansWindow({
			ipcMain: { handle: () => {} },
			preload: "/tmp/plans-preload.js",
			rendererUrl: () => "http://127.0.0.1:5207/index.html",
			stateDir,
			displays: () => [{ workArea: { x: 0, y: 0, width: 1440, height: 900 } }],
			isDev: true,
			backgroundColor: "#141413",
			mainWindow: () => mainWin as never,
			mainShell: () => (mainShellOpen ? (mainShell as never) : null),
			focusMainWindow,
			isTrustedShell: () => true,
			shells: () => (mainShellOpen ? [mainShell as never] : []),
			platform: "darwin",
		});

		ctrl.popOut("session.s1");
		mainShellOpen = false;
		ctrl.openTarget({ kind: "board", projectId: "ao-demo" });
		await ctrl.dockBack("session.s1");
		expect(focusMainWindow).not.toHaveBeenCalled();
	});
});
