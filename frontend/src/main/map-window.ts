// Fork addition (Map). The Map window: one pop-out BrowserWindow at most,
// copying Studio's exact window lifecycle, bounds restore, and IPC security model.

import { BrowserWindow, shell, type BaseWindow, type IpcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import { AoError } from "../../../packages/shared/telemetry/ao-error";
import {
	MAP_CHANGED_CHANNEL,
	MAP_DOCK_BACK_CHANNEL,
	MAP_DOCKED_BACK_CHANNEL,
	MAP_FOCUS_CHANNEL,
	MAP_OPEN_FILE_CHANNEL,
	MAP_OPEN_ROOM_CHANNEL,
	MAP_POP_OUT_CHANNEL,
	MAP_SET_KEEP_ON_TOP_CHANNEL,
	MAP_SHOW_ROOM_CHANNEL,
	MAP_STATE_CHANNEL,
	MAP_WINDOW_PAGE,
	mapWindowHash,
	NO_MAP_WINDOW,
	type MapOpenFileRequest,
	type MapOpenRoomRequest,
	type MapWindowState,
} from "../shared/map-window";
import { MAC_TRAFFIC_LIGHT_ROW_HEIGHT, MAC_WINDOW_BUTTON_RADIUS, MAC_WINDOW_BUTTON_X } from "../shared/window-chrome";
import { openCodemapFileInEditor, type CodemapOpenDeps } from "./codemap-open";
import { isAllowedAppExternalURL } from "./external-open";
import { captureWindowState, readWindowState, resolveRestoredWindowState, writeWindowState, type DisplayWorkArea } from "./window-state";

const DEFAULT_WIDTH = 1440;
const DEFAULT_HEIGHT = 900;
const MIN_SIZE = { minWidth: 800, minHeight: 500 };
const SHOW_FALLBACK_MS = 2_500;
const MAX_ID_LENGTH = 256;
const MAX_PATH_LENGTH = 4096;

export type MapWindowDeps = {
	ipcMain: Pick<IpcMain, "handle">;
	preload: string;
	rendererUrl: () => string;
	stateDir: string;
	displays: () => readonly DisplayWorkArea[];
	isDev: boolean;
	backgroundColor: string;
	mainWindow: () => BaseWindow | null;
	mainShell: () => WebContents | null;
	focusMainWindow: () => void;
	isTrustedShell: (sender: WebContents) => boolean;
	shells: () => Iterable<WebContents>;
	openEditor?: CodemapOpenDeps;
	platform?: NodeJS.Platform;
};

export type MapWindowController = {
	popOut(projectId: string): void;
	dockBack(): Promise<void>;
	focus(): void;
	setKeepOnTop(on: boolean): void;
	openRoom(request: MapOpenRoomRequest): void;
	state(): MapWindowState;
	isMapWebContents(sender: WebContents): boolean;
};

function requireProjectId(value: unknown): string {
	if (typeof value !== "string" || value.length === 0 || value.length > MAX_ID_LENGTH) {
		throw new AoError("MAP_WINDOW_INVALID_PROJECT", "Map window: invalid project id");
	}
	return value;
}

function requireBool(value: unknown): boolean {
	if (typeof value !== "boolean") {
		throw new AoError("MAP_WINDOW_INVALID_BOOL", "Map window: invalid boolean value");
	}
	return value;
}

function parseOpenFileRequest(value: unknown): MapOpenFileRequest {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new AoError("MAP_WINDOW_INVALID_FILE", "Map window: invalid file request");
	}
	const { checkoutPath, filePath, line } = value as Record<string, unknown>;
	if (typeof checkoutPath !== "string" || checkoutPath.length === 0 || checkoutPath.length > MAX_PATH_LENGTH) {
		throw new AoError("MAP_WINDOW_INVALID_CHECKOUT", "Map window: invalid checkout path");
	}
	if (typeof filePath !== "string" || filePath.length === 0 || filePath.length > MAX_PATH_LENGTH) {
		throw new AoError("MAP_WINDOW_INVALID_FILE_PATH", "Map window: invalid file path");
	}
	if (line !== undefined && (typeof line !== "number" || !Number.isInteger(line) || line < 0)) {
		throw new AoError("MAP_WINDOW_INVALID_LINE", "Map window: invalid line number");
	}
	return { checkoutPath, filePath, ...(line !== undefined ? { line } : {}) };
}

function parseOpenRoomRequest(value: unknown): MapOpenRoomRequest {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new AoError("MAP_WINDOW_INVALID_ROOM", "Map window: invalid room request");
	}
	const { projectId, jobId } = value as Record<string, unknown>;
	const safeProject = requireProjectId(projectId);
	if (jobId === undefined) return { projectId: safeProject };
	if (typeof jobId !== "string" || jobId.length === 0 || jobId.length > MAX_ID_LENGTH) {
		throw new AoError("MAP_WINDOW_INVALID_JOB", "Map window: invalid job id");
	}
	return { projectId: safeProject, jobId };
}

export function registerMapWindow(deps: MapWindowDeps): MapWindowController {
	const platform = deps.platform ?? process.platform;
	let win: BrowserWindow | null = null;
	let firstShow: (() => void) | null = null;
	let current: MapWindowState = NO_MAP_WINDOW;

	function setState(next: MapWindowState): void {
		if (next.projectId === current.projectId && next.keepOnTop === current.keepOnTop) return;
		current = next;
		const targets = new Set<WebContents>(deps.shells());
		if (win && !win.isDestroyed()) targets.add(win.webContents);
		for (const contents of targets) {
			if (!contents.isDestroyed()) contents.send(MAP_CHANGED_CHANNEL, current);
		}
	}

	function pageUrl(projectId: string): string {
		const url = new URL(MAP_WINDOW_PAGE, deps.rendererUrl());
		url.hash = mapWindowHash(projectId);
		return url.href;
	}

	function bringForward(target: BrowserWindow): void {
		if (target.isMinimized()) target.restore();
		if (firstShow) firstShow();
		else target.show();
		target.focus();
	}

	function open(projectId: string): void {
		const main = deps.mainWindow();
		if (!main || main.isDestroyed()) throw new AoError("MAP_WINDOW_MAIN_CLOSED", "Map window: the main window is not open");
		const restored = resolveRestoredWindowState(readWindowState(deps.stateDir), deps.displays(), MIN_SIZE);
		const opened = new BrowserWindow({
			title: "Map",
			width: restored?.bounds.width ?? DEFAULT_WIDTH,
			height: restored?.bounds.height ?? DEFAULT_HEIGHT,
			...(restored ? { x: restored.bounds.x, y: restored.bounds.y } : {}),
			...MIN_SIZE,
			backgroundColor: deps.backgroundColor,
			show: false,
			...(platform === "darwin"
				? {
						titleBarStyle: "hiddenInset" as const,
						trafficLightPosition: { x: MAC_WINDOW_BUTTON_X, y: MAC_TRAFFIC_LIGHT_ROW_HEIGHT / 2 - MAC_WINDOW_BUTTON_RADIUS },
					}
				: { autoHideMenuBar: true }),
			webPreferences: {
				preload: deps.preload,
				sandbox: true,
				contextIsolation: true,
				nodeIntegration: false,
				webviewTag: false,
				devTools: deps.isDev,
			},
		});
		win = opened;
		const contents = opened.webContents;
		if (platform !== "darwin") opened.removeMenu();
		opened.on("page-title-updated", (event) => event.preventDefault());

		contents.setWindowOpenHandler(({ url }) => {
			if (isAllowedAppExternalURL(url)) void shell.openExternal(url).catch(() => undefined);
			return { action: "deny" };
		});
		contents.on("will-navigate", (event, url) => {
			if (url !== contents.getURL()) event.preventDefault();
		});
		contents.on("will-prevent-unload", (event) => event.preventDefault());

		let shown = false;
		const show = () => {
			if (shown || win !== opened) return;
			shown = true;
			clearTimeout(fallback);
			if (firstShow === show) firstShow = null;
			opened.show();
			if (restored?.maximized) opened.maximize();
			if (restored?.fullscreen) opened.setFullScreen(true);
		};
		firstShow = show;
		const fallback = setTimeout(show, SHOW_FALLBACK_MS);
		opened.once("ready-to-show", show);

		const closeWithMain = () => {
			if (!opened.isDestroyed()) opened.close();
		};
		main.once("closed", closeWithMain);

		const release = () => {
			if (win !== opened) return;
			win = null;
			firstShow = null;
			clearTimeout(fallback);
			main.removeListener("closed", closeWithMain);
			setState(NO_MAP_WINDOW);
		};
		opened.on("close", () => {
			if (win === opened) writeWindowState(deps.stateDir, captureWindowState(opened));
			release();
		});
		opened.once("closed", release);

		setState({ projectId, keepOnTop: false });
		void contents.loadURL(pageUrl(projectId)).catch(() => undefined);
	}

	function popOut(projectId: string): void {
		if (!win) {
			open(projectId);
			return;
		}
		if (current.projectId !== projectId) {
			void win.webContents.loadURL(pageUrl(projectId)).catch(() => undefined);
			setState({ ...current, projectId });
		}
		bringForward(win);
	}

	function dockBack(): Promise<void> {
		const closing = win;
		const projectId = current.projectId;
		if (!closing || projectId === null) return Promise.resolve();
		return new Promise((resolve) => {
			closing.once("closed", () => {
				const mainShell = deps.mainShell();
				if (mainShell && !mainShell.isDestroyed()) {
					mainShell.send(MAP_DOCKED_BACK_CHANNEL, projectId);
					deps.focusMainWindow();
				}
				resolve();
			});
			closing.close();
		});
	}

	function focus(): void {
		if (win) bringForward(win);
	}

	function setKeepOnTop(on: boolean): void {
		if (!win) return;
		win.setAlwaysOnTop(on, "floating");
		setState({ ...current, keepOnTop: on });
	}

	function openRoom(request: MapOpenRoomRequest): void {
		const mainShell = deps.mainShell();
		if (!mainShell || mainShell.isDestroyed()) return;
		mainShell.send(MAP_SHOW_ROOM_CHANNEL, request);
		deps.focusMainWindow();
	}

	function assertAllowedSender(event: IpcMainInvokeEvent): void {
		const sender = event.sender;
		if (deps.isTrustedShell(sender)) return;
		if (win && !win.isDestroyed() && win.webContents === sender) return;
		throw new AoError("MAP_WINDOW_UNTRUSTED_SENDER", "Map window: untrusted sender");
	}

	deps.ipcMain.handle(MAP_POP_OUT_CHANNEL, (event, projectId: unknown) => {
		assertAllowedSender(event);
		popOut(requireProjectId(projectId));
	});
	deps.ipcMain.handle(MAP_DOCK_BACK_CHANNEL, (event) => {
		assertAllowedSender(event);
		return dockBack();
	});
	deps.ipcMain.handle(MAP_FOCUS_CHANNEL, (event) => {
		assertAllowedSender(event);
		focus();
	});
	deps.ipcMain.handle(MAP_SET_KEEP_ON_TOP_CHANNEL, (event, on: unknown) => {
		assertAllowedSender(event);
		setKeepOnTop(requireBool(on));
	});
	deps.ipcMain.handle(MAP_STATE_CHANNEL, (event) => {
		assertAllowedSender(event);
		return current;
	});
	deps.ipcMain.handle(MAP_OPEN_ROOM_CHANNEL, (event, request: unknown) => {
		assertAllowedSender(event);
		openRoom(parseOpenRoomRequest(request));
	});
	deps.ipcMain.handle(MAP_OPEN_FILE_CHANNEL, async (event, request: unknown) => {
		assertAllowedSender(event);
		const parsed = parseOpenFileRequest(request);
		if (!deps.openEditor) {
			throw new AoError("MAP_WINDOW_NO_EDITOR_DEPS", "Map window: editor handoff is not configured");
		}
		await openCodemapFileInEditor(deps.openEditor, parsed);
	});

	return {
		popOut,
		dockBack,
		focus,
		setKeepOnTop,
		openRoom,
		state: () => current,
		isMapWebContents: (sender) => win !== null && !win.isDestroyed() && win.webContents === sender,
	};
}
