// @vitest-environment node
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { MAP_OPEN_FILE_CHANNEL, MAP_POP_OUT_CHANNEL, MAP_STATE_CHANNEL, NO_MAP_WINDOW } from "../shared/map-window";

const mockState = vi.hoisted(() => ({
	instances: [] as Array<EventEmitter & {
		webContents: EventEmitter & {
			id: number;
			isDestroyed: () => boolean;
			send: ReturnType<typeof vi.fn>;
			loadURL: ReturnType<typeof vi.fn>;
			getURL: () => string;
			setWindowOpenHandler: ReturnType<typeof vi.fn>;
		};
		isDestroyed: () => boolean;
		isMinimized: () => boolean;
		restore: ReturnType<typeof vi.fn>;
		show: ReturnType<typeof vi.fn>;
		focus: ReturnType<typeof vi.fn>;
		close: ReturnType<typeof vi.fn>;
		setAlwaysOnTop: ReturnType<typeof vi.fn>;
		removeMenu: ReturnType<typeof vi.fn>;
		getBounds: () => { x: number; y: number; width: number; height: number };
		isMaximized: () => boolean;
		isFullScreen: () => boolean;
	}>,
}));

vi.mock("electron", async () => {
	const { EventEmitter: EE } = await import("node:events");
	class MockBrowserWindow extends EE {
		webContents: (typeof mockState.instances)[number]["webContents"];
		destroyed = false;
		constructor() {
			super();
			const wc = Object.assign(new EE(), {
				id: 100 + mockState.instances.length,
				isDestroyed: () => this.destroyed,
				send: vi.fn(),
				loadURL: vi.fn().mockResolvedValue(undefined),
				getURL: () => "http://127.0.0.1:5173/map.html#/map/proj-1",
				setWindowOpenHandler: vi.fn(),
			});
			this.webContents = wc;
			mockState.instances.push(this as unknown as (typeof mockState.instances)[number]);
		}
		isDestroyed = () => this.destroyed;
		isMinimized = () => false;
		restore = vi.fn();
		show = vi.fn();
		focus = vi.fn();
		close = vi.fn(() => {
			this.emit("close");
			this.destroyed = true;
			this.emit("closed");
		});
		setAlwaysOnTop = vi.fn();
		removeMenu = vi.fn();
		getBounds = () => ({ x: 0, y: 0, width: 1440, height: 900 });
		isMaximized = () => false;
		isFullScreen = () => false;
	}
	return {
		BrowserWindow: MockBrowserWindow,
		shell: { openExternal: vi.fn().mockResolvedValue(undefined) },
	};
});

import { registerMapWindow } from "./map-window";

describe("registerMapWindow", () => {
	it("pops out, sets keep on top, docks back, and rejects untrusted IPC senders", async () => {
		mockState.instances.length = 0;
		const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
		const mainWin = Object.assign(new EventEmitter(), { isDestroyed: () => false });
		const mainShell = Object.assign(new EventEmitter(), { id: 1, isDestroyed: () => false, send: vi.fn() });
		const focusMainWindow = vi.fn();

		const ctrl = registerMapWindow({
			ipcMain: {
				handle: (ch, fn) => {
					handlers.set(ch, fn as (event: unknown, ...args: unknown[]) => unknown);
				},
			},
			preload: "/tmp/map-preload.js",
			rendererUrl: () => "http://127.0.0.1:5173/index.html",
			stateDir: "/tmp/ao-map-test-state",
			displays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }],
			isDev: true,
			backgroundColor: "#141413",
			mainWindow: () => mainWin as never,
			mainShell: () => mainShell as never,
			focusMainWindow,
			isTrustedShell: (sender) => sender === (mainShell as unknown),
			shells: () => [mainShell as never],
			platform: "darwin",
		});

		expect(ctrl.state()).toEqual(NO_MAP_WINDOW);

		// Untrusted sender rejected
		expect(() => handlers.get(MAP_STATE_CHANNEL)?.({ sender: { id: 999 } })).toThrow("untrusted sender");

		// Pop out via trusted sender
		handlers.get(MAP_POP_OUT_CHANNEL)?.({ sender: mainShell }, "proj-1");
		expect(ctrl.state()).toEqual({ projectId: "proj-1", keepOnTop: false });
		expect(mockState.instances).toHaveLength(1);

		ctrl.setKeepOnTop(true);
		expect(ctrl.state().keepOnTop).toBe(true);
		expect(mockState.instances[0].setAlwaysOnTop).toHaveBeenCalledWith(true, "floating");

		await ctrl.dockBack();
		expect(ctrl.state()).toEqual(NO_MAP_WINDOW);
		expect(focusMainWindow).toHaveBeenCalledTimes(1);

		// map:openFile rejects arbitrary caller checkoutPath without valid projectId
		await expect(
			handlers.get(MAP_OPEN_FILE_CHANNEL)?.({ sender: mainShell }, { checkoutPath: "/", filePath: "/etc/passwd" }),
		).rejects.toThrow("invalid project id");
	});
});
