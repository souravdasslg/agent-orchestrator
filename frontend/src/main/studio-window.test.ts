// @vitest-environment node
// Fork addition (Crew). The Studio window's main-process side, with a mocked electron.
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	NO_STUDIO_WINDOW,
	STUDIO_CHANGED_CHANNEL,
	STUDIO_DOCK_BACK_CHANNEL,
	STUDIO_DOCKED_BACK_CHANNEL,
	STUDIO_FOCUS_CHANNEL,
	STUDIO_OPEN_ROOM_CHANNEL,
	STUDIO_OPEN_SESSION_CHANNEL,
	STUDIO_POP_OUT_CHANNEL,
	STUDIO_SET_KEEP_ON_TOP_CHANNEL,
	STUDIO_SHOW_ROOM_CHANNEL,
	STUDIO_SHOW_SESSION_CHANNEL,
	STUDIO_STATE_CHANNEL,
} from "../shared/studio-window";
import { MAC_TRAFFIC_LIGHT_ROW_HEIGHT, MAC_WINDOW_BUTTON_RADIUS, MAC_WINDOW_BUTTON_X } from "../shared/window-chrome";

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

type Prevented = { prevented: boolean; preventDefault(): void };
const event = (): Prevented => ({
	prevented: false,
	preventDefault() {
		this.prevented = true;
	},
});

class FakeContents extends EventEmitter {
	destroyed = false;
	url = "";
	openHandler: ((details: { url: string }) => { action: string }) | null = null;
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
	setWindowOpenHandler(handler: (details: { url: string }) => { action: string }) {
		this.openHandler = handler;
	}
	isDestroyed() {
		return this.destroyed;
	}
}

class FakeWindow extends EventEmitter {
	readonly webContents = new FakeContents(100 + windows.length);
	destroyed = false;
	visible = false;
	minimized = false;
	maximized = false;
	fullscreen = false;
	bounds = { x: 10, y: 20, width: 1440, height: 900 };
	readonly focus = vi.fn();
	readonly removeMenu = vi.fn();
	readonly setAlwaysOnTop = vi.fn();
	readonly restore = vi.fn(() => {
		this.minimized = false;
	});
	constructor(readonly options: Record<string, unknown>) {
		super();
	}
	show() {
		this.visible = true;
	}
	maximize() {
		this.maximized = true;
	}
	setFullScreen(on: boolean) {
		this.fullscreen = on;
	}
	isMinimized() {
		return this.minimized;
	}
	isMaximized() {
		return this.maximized;
	}
	isFullScreen() {
		return this.fullscreen;
	}
	getBounds() {
		return this.bounds;
	}
	getNormalBounds() {
		return this.bounds;
	}
	isDestroyed() {
		return this.destroyed;
	}
	close() {
		if (this.destroyed) return;
		const closing = event();
		this.emit("close", closing);
		if (closing.prevented) return;
		this.destroyed = true;
		this.webContents.destroyed = true;
		this.emit("closed");
	}
}

class FakeMainWindow extends EventEmitter {
	destroyed = false;
	isDestroyed() {
		return this.destroyed;
	}
	close() {
		this.destroyed = true;
		this.emit("closed");
	}
}

const windows: FakeWindow[] = [];
electron.create = (options) => {
	const window = new FakeWindow(options);
	windows.push(window);
	return window;
};

const { registerStudioWindow } = await import("./studio-window");

const tempDirs: string[] = [];
beforeEach(() => {
	windows.length = 0;
	electron.openExternal.mockClear();
});
afterEach(() => {
	for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

type Handler = (event: { sender: unknown }, ...args: unknown[]) => unknown;

function setup(options: { platform?: NodeJS.Platform; isDev?: boolean; rendererUrl?: string } = {}) {
	const userData = mkdtempSync(path.join(os.tmpdir(), "ao-studio-window-"));
	tempDirs.push(userData);
	const stateDir = path.join(userData, "studio");
	const handlers = new Map<string, Handler>();
	const main = new FakeMainWindow();
	const shell = new FakeContents(1);
	const focusMainWindow = vi.fn();
	const controller = registerStudioWindow({
		ipcMain: { handle: (channel: string, handler: Handler) => void handlers.set(channel, handler) } as never,
		preload: "/app/.vite/build/preload.js",
		rendererUrl: () => options.rendererUrl ?? "app://renderer/index.html",
		stateDir,
		displays: () => [{ workArea: { x: 0, y: 0, width: 2560, height: 1440 } }],
		isDev: options.isDev ?? false,
		backgroundColor: "#0c0c0e",
		mainWindow: () => (main.destroyed ? null : main) as never,
		mainShell: () => (main.destroyed ? null : shell) as never,
		focusMainWindow,
		isTrustedShell: (sender) => (sender as unknown) === shell,
		shells: () => (main.destroyed ? [] : [shell]) as never,
		platform: options.platform ?? "darwin",
	});
	const call = (channel: string, sender: unknown, ...args: unknown[]) => handlers.get(channel)!({ sender }, ...args);
	const changes = (contents: FakeContents) =>
		contents.send.mock.calls.filter(([channel]) => channel === STUDIO_CHANGED_CHANNEL).map(([, state]) => state);
	return { stateDir, main, shell, focusMainWindow, controller, handlers, call, changes };
}

describe("the Studio window", () => {
	it("opens one hardened window on the project, looking like the main window on macOS", () => {
		const h = setup();
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		expect(windows).toHaveLength(1);
		const [studio] = windows;
		expect(studio.options).toMatchObject({
			title: "Studio",
			width: 1440,
			height: 900,
			backgroundColor: "#0c0c0e",
			show: false,
			titleBarStyle: "hiddenInset",
			trafficLightPosition: { x: MAC_WINDOW_BUTTON_X, y: MAC_TRAFFIC_LIGHT_ROW_HEIGHT / 2 - MAC_WINDOW_BUTTON_RADIUS },
		});
		expect(studio.options).not.toHaveProperty("x");
		expect(studio.options).not.toHaveProperty("transparent");
		expect(studio.options.webPreferences).toEqual({
			preload: "/app/.vite/build/preload.js",
			sandbox: true,
			contextIsolation: true,
			nodeIntegration: false,
			webviewTag: false,
			devTools: false,
		});
		expect(studio.removeMenu).not.toHaveBeenCalled();
		expect(studio.webContents.loadURL).toHaveBeenCalledWith("app://renderer/studio.html#/studio/proj-1");
		// Hidden until the page has painted.
		expect(studio.visible).toBe(false);
		studio.emit("ready-to-show");
		expect(studio.visible).toBe(true);
		expect(h.changes(h.shell)).toEqual([{ projectId: "proj-1", keepOnTop: false }]);
		expect(h.call(STUDIO_STATE_CHANNEL, h.shell)).toEqual({ projectId: "proj-1", keepOnTop: false });
	});

	it("keeps the native frame and no app menu on Windows and Linux; dev builds get DevTools and the dev server's page", () => {
		for (const platform of ["win32", "linux"] as const) {
			windows.length = 0;
			const h = setup({ platform, isDev: true, rendererUrl: "http://localhost:5173" });
			h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "my project");
			const [studio] = windows;
			expect(studio.options).not.toHaveProperty("titleBarStyle");
			expect(studio.options.autoHideMenuBar).toBe(true);
			expect(studio.removeMenu).toHaveBeenCalledOnce();
			expect((studio.options.webPreferences as Record<string, unknown>).devTools).toBe(true);
			expect(studio.webContents.loadURL).toHaveBeenCalledWith("http://localhost:5173/studio.html#/studio/my%20project");
		}
	});

	it("pops out twice into one window: the same project comes forward, another project moves it there", () => {
		const h = setup();
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		const [studio] = windows;
		studio.emit("ready-to-show");
		studio.minimized = true;
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		expect(windows).toHaveLength(1);
		expect(studio.restore).toHaveBeenCalledOnce();
		expect(studio.focus).toHaveBeenCalledOnce();
		expect(studio.webContents.loadURL).toHaveBeenCalledOnce();
		// Nothing changed, so nothing is broadcast.
		expect(h.changes(h.shell)).toHaveLength(1);

		h.call(STUDIO_POP_OUT_CHANNEL, studio.webContents, "proj-2");
		expect(windows).toHaveLength(1);
		expect(studio.webContents.loadURL).toHaveBeenLastCalledWith("app://renderer/studio.html#/studio/proj-2");
		expect(studio.focus).toHaveBeenCalledTimes(2);
		expect(h.changes(h.shell).at(-1)).toEqual({ projectId: "proj-2", keepOnTop: false });
		expect(h.changes(studio.webContents).at(-1)).toEqual({ projectId: "proj-2", keepOnTop: false });
	});

	it("brings a window forward that has not painted yet, showing it", () => {
		const h = setup();
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		h.call(STUDIO_FOCUS_CHANNEL, h.shell);
		expect(windows[0].visible).toBe(true);
		expect(windows[0].focus).toHaveBeenCalledOnce();
	});

	it("docks back: closes, tells every window it closed, then has the main window show the project", async () => {
		const h = setup();
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		const [studio] = windows;
		await h.call(STUDIO_DOCK_BACK_CHANNEL, studio.webContents);
		expect(studio.destroyed).toBe(true);
		const sent = h.shell.send.mock.calls.map(([channel, value]) => [channel, value]);
		expect(sent.slice(-2)).toEqual([
			[STUDIO_CHANGED_CHANNEL, NO_STUDIO_WINDOW],
			[STUDIO_DOCKED_BACK_CHANNEL, "proj-1"],
		]);
		expect(h.focusMainWindow).toHaveBeenCalledOnce();
		expect(h.call(STUDIO_STATE_CHANNEL, h.shell)).toEqual(NO_STUDIO_WINDOW);
		// With no Studio window there is nothing to dock back.
		await h.call(STUDIO_DOCK_BACK_CHANNEL, h.shell);
		expect(h.focusMainWindow).toHaveBeenCalledOnce();
	});

	it("keeps on top at the floating level, says so, and forgets it once closed", () => {
		const h = setup();
		h.call(STUDIO_SET_KEEP_ON_TOP_CHANNEL, h.shell, true);
		expect(h.call(STUDIO_STATE_CHANNEL, h.shell)).toEqual(NO_STUDIO_WINDOW);
		expect(h.changes(h.shell)).toEqual([]);

		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		const [studio] = windows;
		h.call(STUDIO_SET_KEEP_ON_TOP_CHANNEL, studio.webContents, true);
		expect(studio.setAlwaysOnTop).toHaveBeenLastCalledWith(true, "floating");
		expect(h.changes(h.shell).at(-1)).toEqual({ projectId: "proj-1", keepOnTop: true });
		expect(h.changes(studio.webContents).at(-1)).toEqual({ projectId: "proj-1", keepOnTop: true });
		h.call(STUDIO_SET_KEEP_ON_TOP_CHANNEL, h.shell, false);
		expect(studio.setAlwaysOnTop).toHaveBeenLastCalledWith(false, "floating");
		expect(h.call(STUDIO_STATE_CHANNEL, h.shell)).toEqual({ projectId: "proj-1", keepOnTop: false });
		h.call(STUDIO_SET_KEEP_ON_TOP_CHANNEL, h.shell, true);
		studio.close();
		expect(h.call(STUDIO_STATE_CHANNEL, h.shell)).toEqual(NO_STUDIO_WINDOW);
	});

	it("closes with the main window", () => {
		const h = setup();
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		const [studio] = windows;
		h.main.close();
		expect(studio.destroyed).toBe(true);
		expect(h.controller.state()).toEqual(NO_STUDIO_WINDOW);
		expect(h.focusMainWindow).not.toHaveBeenCalled();
	});

	it("closes by its own close button, telling the main window, without docking back", () => {
		const h = setup();
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		const [studio] = windows;
		studio.close();
		expect(h.changes(h.shell).at(-1)).toEqual(NO_STUDIO_WINDOW);
		expect(h.shell.send.mock.calls.some(([channel]) => channel === STUDIO_DOCKED_BACK_CHANNEL)).toBe(false);
		expect(h.focusMainWindow).not.toHaveBeenCalled();
		// The main window no longer closes a Studio window that is gone.
		expect(h.main.listenerCount("closed")).toBe(0);
		// A later pop out opens a new one.
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		expect(windows).toHaveLength(2);
	});

	it("stops being the Studio window as it starts to close, so a pop out meanwhile opens a new one", () => {
		const h = setup();
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		const [closing] = windows;
		// Electron emits close, then closed once the page has unloaded.
		closing.emit("close", event());
		expect(h.changes(h.shell).at(-1)).toEqual(NO_STUDIO_WINDOW);
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-2");
		expect(windows).toHaveLength(2);
		closing.destroyed = true;
		closing.emit("closed");
		expect(h.controller.state()).toEqual({ projectId: "proj-2", keepOnTop: false });
		expect(h.main.listenerCount("closed")).toBe(1);
	});

	it("keeps its size and place under the state dir, and opens there again", () => {
		const h = setup();
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		windows[0].bounds = { x: 2600, y: 40, width: 1200, height: 800 };
		windows[0].close();
		const saved = JSON.parse(readFileSync(path.join(h.stateDir, "window-state.json"), "utf8"));
		expect(saved).toEqual({ bounds: { x: 2600, y: 40, width: 1200, height: 800 }, maximized: false, fullscreen: false });
		// Off every display now: the default size, placed by the OS.
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		expect(windows[1].options).toMatchObject({ width: 1440, height: 900 });
		expect(windows[1].options).not.toHaveProperty("x");
		windows[1].close();

		writeFileSync(path.join(h.stateDir, "window-state.json"), JSON.stringify({ bounds: { x: 100, y: 50, width: 1200, height: 800 }, maximized: true, fullscreen: false }));
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		expect(windows[2].options).toMatchObject({ x: 100, y: 50, width: 1200, height: 800 });
		windows[2].emit("ready-to-show");
		expect(windows[2].maximized).toBe(true);
	});

	it("answers only the trusted shell and the Studio window itself", async () => {
		const h = setup();
		const stranger = new FakeContents(99);
		for (const [channel, args] of [
			[STUDIO_POP_OUT_CHANNEL, ["proj-1"]],
			[STUDIO_DOCK_BACK_CHANNEL, []],
			[STUDIO_FOCUS_CHANNEL, []],
			[STUDIO_SET_KEEP_ON_TOP_CHANNEL, [true]],
			[STUDIO_OPEN_ROOM_CHANNEL, [{ projectId: "proj-1" }]],
			[STUDIO_STATE_CHANNEL, []],
		] as const) {
			expect(() => h.call(channel, stranger, ...args)).toThrow(/untrusted sender/);
		}
		expect(windows).toHaveLength(0);
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		const [studio] = windows;
		expect(h.call(STUDIO_STATE_CHANNEL, studio.webContents)).toEqual({ projectId: "proj-1", keepOnTop: false });
		expect(() => h.call(STUDIO_FOCUS_CHANNEL, stranger)).toThrow(/untrusted sender/);
		// Once closed, its page is no one.
		studio.close();
		expect(() => h.call(STUDIO_STATE_CHANNEL, studio.webContents)).toThrow(/untrusted sender/);
	});

	it("refuses bad arguments", () => {
		const h = setup();
		for (const projectId of ["", 42, undefined, null, { id: "proj-1" }, "p".repeat(257)]) {
			expect(() => h.call(STUDIO_POP_OUT_CHANNEL, h.shell, projectId)).toThrow(/invalid project id/);
		}
		expect(windows).toHaveLength(0);
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "p".repeat(256));
		for (const on of ["yes", 1, undefined]) {
			expect(() => h.call(STUDIO_SET_KEEP_ON_TOP_CHANNEL, h.shell, on)).toThrow(/invalid keep on top/);
		}
		expect(windows[0].setAlwaysOnTop).not.toHaveBeenCalled();
	});

	it("opens a crew room in the main window and brings it forward", () => {
		const h = setup();
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		const [studio] = windows;
		const rooms = () => h.shell.send.mock.calls.filter(([channel]) => channel === STUDIO_SHOW_ROOM_CHANNEL).map(([, request]) => request);
		h.call(STUDIO_OPEN_ROOM_CHANNEL, studio.webContents, { projectId: "proj-1", jobId: "job-7", extra: "dropped" });
		h.call(STUDIO_OPEN_ROOM_CHANNEL, h.shell, { projectId: "proj-2", jobId: undefined });
		// The start screen in place of a room: a job given with it is dropped.
		h.call(STUDIO_OPEN_ROOM_CHANNEL, studio.webContents, { projectId: "proj-1", jobId: "job-7", start: true });
		h.call(STUDIO_OPEN_ROOM_CHANNEL, studio.webContents, { projectId: "proj-1", start: false });
		expect(rooms()).toEqual([{ projectId: "proj-1", jobId: "job-7" }, { projectId: "proj-2" }, { projectId: "proj-1", start: true }, { projectId: "proj-1" }]);
		expect(h.focusMainWindow).toHaveBeenCalledTimes(4);
		// The Studio window stays as it was.
		expect(studio.destroyed).toBe(false);
		expect(h.controller.state()).toEqual({ projectId: "proj-1", keepOnTop: false });

		for (const request of [null, "proj-1", ["proj-1"], { jobId: "job-7" }, { projectId: "" }]) {
			expect(() => h.call(STUDIO_OPEN_ROOM_CHANNEL, h.shell, request)).toThrow(/invalid (room request|project id)/);
		}
		for (const jobId of ["", 7, null, "j".repeat(257)]) {
			expect(() => h.call(STUDIO_OPEN_ROOM_CHANNEL, h.shell, { projectId: "proj-1", jobId })).toThrow(/invalid job id/);
		}
		for (const start of ["yes", 1, null]) {
			expect(() => h.call(STUDIO_OPEN_ROOM_CHANNEL, h.shell, { projectId: "proj-1", start })).toThrow(/invalid start value/);
		}
		expect(rooms()).toHaveLength(4);

		// With the main window gone there is no room to open, and no new window either.
		h.main.close();
		h.call(STUDIO_OPEN_ROOM_CHANNEL, h.shell, { projectId: "proj-1" });
		expect(h.focusMainWindow).toHaveBeenCalledTimes(4);
	});

	it("opens no in-app windows, never leaves the app's page, and cannot be held open by its page", () => {
		const h = setup();
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		const [studio] = windows;
		const contents = studio.webContents;
		expect(contents.openHandler!({ url: "https://example.com/docs" })).toEqual({ action: "deny" });
		expect(electron.openExternal).toHaveBeenCalledWith("https://example.com/docs");
		expect(contents.openHandler!({ url: "file:///etc/passwd" })).toEqual({ action: "deny" });
		expect(electron.openExternal).toHaveBeenCalledOnce();

		const away = event();
		contents.emit("will-navigate", away, "https://evil.example/");
		expect(away.prevented).toBe(true);
		const reload = event();
		contents.emit("will-navigate", reload, contents.getURL());
		expect(reload.prevented).toBe(false);
		const stay = event();
		contents.emit("will-prevent-unload", stay);
		expect(stay.prevented).toBe(true);
		const retitle = event();
		studio.emit("page-title-updated", retitle, "Orchestrator");
		expect(retitle.prevented).toBe(true);
	});

	it("is wired in main.ts with its state under userData/studio and the shell's trust check", () => {
		const main = readFileSync(path.join(process.cwd(), "src/main.ts"), "utf8");
		expect(main).toMatch(/registerStudioWindow\(\{[^}]*preload: path\.join\(__dirname, "studio-preload\.cjs"\)/);
		expect(main).toMatch(/registerStudioWindow\(\{[^}]*stateDir: path\.join\(app\.getPath\("userData"\), "studio"\)/);
		expect(main).toMatch(/isTrustedShell: \(sender\) => trustedShellWebContents\.get\(sender\.id\) === sender/);
	});

	it("opens a session (or its Browser tab) in the main window and validates arguments", () => {
		const h = setup();
		h.call(STUDIO_POP_OUT_CHANNEL, h.shell, "proj-1");
		const [studio] = windows;
		const sessions = () => h.shell.send.mock.calls.filter(([channel]) => channel === STUDIO_SHOW_SESSION_CHANNEL).map(([, req]) => req);
		h.call(STUDIO_OPEN_SESSION_CHANNEL, studio.webContents, { projectId: "proj-1", sessionId: "sess-b", tab: "browser", extra: "dropped" });
		h.call(STUDIO_OPEN_SESSION_CHANNEL, studio.webContents, { projectId: "proj-1", sessionId: "sess-a" });
		expect(sessions()).toEqual([
			{ projectId: "proj-1", sessionId: "sess-b", tab: "browser" },
			{ projectId: "proj-1", sessionId: "sess-a" },
		]);
		expect(h.focusMainWindow).toHaveBeenCalledTimes(2);
		for (const bad of [null, {}, { projectId: "proj-1", sessionId: "" }, { projectId: "proj-1", sessionId: "s", tab: "evil" }]) {
			expect(() => h.call(STUDIO_OPEN_SESSION_CHANNEL, studio.webContents, bad)).toThrow(/invalid/);
		}
	});
});
