// Fork addition (Crew). The Studio window: a second app window, one at most,
// that shows one project's crew floor, say on a second monitor. It loads the
// renderer's Studio page (studio.html), which starts none of the main window's
// runtimes. It closes with the main window and on quit, keeps its size and
// place between runs, and tells every app window when it opens, closes, moves
// to another project or changes Keep on top. It can also ask the main window
// to open a crew room or the start screen, and come forward.

import { BrowserWindow, shell, type BaseWindow, type IpcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import { AoError } from "../../../packages/shared/telemetry/ao-error";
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
	STUDIO_WINDOW_PAGE,
	studioWindowHash,
	type StudioRoomRequest,
	type StudioSessionRequest,
	type StudioWindowState,
} from "../shared/studio-window";
import { MAC_TRAFFIC_LIGHT_ROW_HEIGHT, MAC_WINDOW_BUTTON_RADIUS, MAC_WINDOW_BUTTON_X } from "../shared/window-chrome";
import { isAllowedAppExternalURL } from "./external-open";
import { captureWindowState, readWindowState, resolveRestoredWindowState, writeWindowState, type DisplayWorkArea } from "./window-state";

const DEFAULT_WIDTH = 1440;
const DEFAULT_HEIGHT = 900;
const MIN_SIZE = { minWidth: 640, minHeight: 400 };
/** A page that never paints must not leave an open Studio window invisible. */
const SHOW_FALLBACK_MS = 2_500;
const MAX_PROJECT_ID_LENGTH = 256;
const MAX_JOB_ID_LENGTH = 256;

export type StudioWindowDeps = {
	ipcMain: Pick<IpcMain, "handle">;
	/** The app's main preload, which exposes window.ao and window.aoStudio. */
	preload: string;
	/** The app's renderer page: the dev server in development, app://renderer/index.html packaged. */
	rendererUrl: () => string;
	/** Where the window keeps its size and place: userData/studio. */
	stateDir: string;
	displays: () => readonly DisplayWorkArea[];
	isDev: boolean;
	/** The main window's native background, shown until the page paints. */
	backgroundColor: string;
	/** The main window while it is open: the Studio window opens beside it and closes with it. */
	mainWindow: () => BaseWindow | null;
	/** The main window's page, told which project's Studio to show when the Studio window docks back, and which crew room to open. */
	mainShell: () => WebContents | null;
	focusMainWindow: () => void;
	/** Whether a sender is one of the app's trusted shell pages. */
	isTrustedShell: (sender: WebContents) => boolean;
	/** Every trusted shell page, told of each change. */
	shells: () => Iterable<WebContents>;
	platform?: NodeJS.Platform;
};

export type StudioWindowController = {
	popOut(projectId: string): void;
	dockBack(): Promise<void>;
	focus(): void;
	setKeepOnTop(on: boolean): void;
	openRoom(request: StudioRoomRequest): void;
	openSession(request: StudioSessionRequest): void;
	state(): StudioWindowState;
	/** True when sender is the live Studio window's WebContents. */
	isStudioWebContents(sender: WebContents): boolean;
};

function projectIdArgument(value: unknown): string {
	if (typeof value !== "string" || value.length === 0 || value.length > MAX_PROJECT_ID_LENGTH) {
		throw new AoError("STUDIO_WINDOW_INVALID_PROJECT", "Studio window: invalid project id");
	}
	return value;
}

/** A room request rebuilt from its checked fields only. */
function roomRequestArgument(value: unknown): StudioRoomRequest {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new AoError("STUDIO_WINDOW_INVALID_ROOM", "Studio window: invalid room request");
	const { projectId, jobId, start } = value as Record<string, unknown>;
	const request: StudioRoomRequest = { projectId: projectIdArgument(projectId) };
	if (start !== undefined && typeof start !== "boolean") throw new AoError("STUDIO_WINDOW_INVALID_START", "Studio window: invalid start value");
	if (start) return { ...request, start: true };
	if (jobId === undefined) return request;
	if (typeof jobId !== "string" || jobId.length === 0 || jobId.length > MAX_JOB_ID_LENGTH) throw new AoError("STUDIO_WINDOW_INVALID_JOB", "Studio window: invalid job id");
	return { ...request, jobId };
}

function booleanArgument(value: unknown): boolean {
	if (typeof value !== "boolean") throw new AoError("STUDIO_WINDOW_INVALID_KEEP_ON_TOP", "Studio window: invalid keep on top value");
	return value;
}

/** A session request rebuilt from its checked fields only. */
function sessionRequestArgument(value: unknown): StudioSessionRequest {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new AoError("STUDIO_WINDOW_INVALID_SESSION", "Studio window: invalid session request");
	}
	const { projectId, sessionId, tab } = value as Record<string, unknown>;
	const safeProjectId = projectIdArgument(projectId);
	if (typeof sessionId !== "string" || sessionId.length === 0 || sessionId.length > MAX_JOB_ID_LENGTH) {
		throw new AoError("STUDIO_WINDOW_INVALID_SESSION_ID", "Studio window: invalid session id");
	}
	if (tab !== undefined && tab !== "chat" && tab !== "browser") {
		throw new AoError("STUDIO_WINDOW_INVALID_SESSION_TAB", "Studio window: invalid session tab");
	}
	return tab ? { projectId: safeProjectId, sessionId, tab } : { projectId: safeProjectId, sessionId };
}

export function registerStudioWindow(deps: StudioWindowDeps): StudioWindowController {
	const platform = deps.platform ?? process.platform;
	let window: BrowserWindow | null = null;
	// The first show of the current window, until it has happened: it also restores a saved maximize or fullscreen.
	let firstShow: (() => void) | null = null;
	let current: StudioWindowState = NO_STUDIO_WINDOW;

	function setState(next: StudioWindowState): void {
		if (next.projectId === current.projectId && next.keepOnTop === current.keepOnTop) return;
		current = next;
		const targets = new Set<WebContents>(deps.shells());
		if (window && !window.isDestroyed()) targets.add(window.webContents);
		for (const contents of targets) {
			if (!contents.isDestroyed()) contents.send(STUDIO_CHANGED_CHANNEL, current);
		}
	}

	function pageUrl(projectId: string): string {
		const url = new URL(STUDIO_WINDOW_PAGE, deps.rendererUrl());
		url.hash = studioWindowHash(projectId);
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
		if (!main || main.isDestroyed()) throw new AoError("STUDIO_WINDOW_MAIN_CLOSED", "Studio window: the main window is not open");
		const restored = resolveRestoredWindowState(readWindowState(deps.stateDir), deps.displays(), MIN_SIZE);
		const opened = new BrowserWindow({
			title: "Studio",
			width: restored?.bounds.width ?? DEFAULT_WIDTH,
			height: restored?.bounds.height ?? DEFAULT_HEIGHT,
			...(restored ? { x: restored.bounds.x, y: restored.bounds.y } : {}),
			...MIN_SIZE,
			backgroundColor: deps.backgroundColor,
			show: false,
			// macOS keeps the main window's inset traffic lights. Windows and Linux get the
			// native frame: the main window's painted titlebar controls act on the main window only.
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
		window = opened;
		const contents = opened.webContents;
		// The app menu's commands act on the main window's page, so the Studio window has none.
		if (platform !== "darwin") opened.removeMenu();
		// The renderer's document title is the app's; this window keeps its own.
		opened.on("page-title-updated", (event) => event.preventDefault());

		// Same rules as the main window: no in-app windows, no leaving the app's page.
		// Allowed external links open in the OS browser.
		contents.setWindowOpenHandler(({ url }) => {
			if (isAllowedAppExternalURL(url)) void shell.openExternal(url).catch(() => undefined);
			return { action: "deny" };
		});
		contents.on("will-navigate", (event, url) => {
			if (url !== contents.getURL()) event.preventDefault();
		});
		// A page asking to stay must not keep the window open after the main window closed or the app quit.
		contents.on("will-prevent-unload", (event) => event.preventDefault());

		let shown = false;
		const show = () => {
			if (shown || window !== opened) return;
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
		// The window stops being the Studio window as it starts to close, so a pop out
		// meanwhile opens a new one. Released once, whichever event comes first.
		const release = () => {
			if (window !== opened) return;
			window = null;
			firstShow = null;
			clearTimeout(fallback);
			main.removeListener("closed", closeWithMain);
			setState(NO_STUDIO_WINDOW);
		};
		opened.on("close", () => {
			if (window === opened) writeWindowState(deps.stateDir, captureWindowState(opened));
			release();
		});
		opened.once("closed", release);

		setState({ projectId, keepOnTop: false });
		void contents.loadURL(pageUrl(projectId)).catch(() => undefined);
	}

	function popOut(projectId: string): void {
		if (!window) {
			open(projectId);
			return;
		}
		if (current.projectId !== projectId) {
			// The page follows the new hash route; a load it supersedes rejects, which is fine.
			void window.webContents.loadURL(pageUrl(projectId)).catch(() => undefined);
			setState({ ...current, projectId });
		}
		bringForward(window);
	}

	function dockBack(): Promise<void> {
		const closing = window;
		const projectId = current.projectId;
		if (!closing || projectId === null) return Promise.resolve();
		return new Promise((resolve) => {
			// After the state change the window's own close listeners send, so the main
			// window hears that the Studio window is gone before it is asked to show the project.
			closing.once("closed", () => {
				const mainShell = deps.mainShell();
				// No main window left (it closed too): nothing to show, and focusing would open a new one.
				if (mainShell && !mainShell.isDestroyed()) {
					mainShell.send(STUDIO_DOCKED_BACK_CHANNEL, projectId);
					deps.focusMainWindow();
				}
				resolve();
			});
			closing.close();
		});
	}

	function focus(): void {
		if (window) bringForward(window);
	}

	function setKeepOnTop(on: boolean): void {
		if (!window) return;
		window.setAlwaysOnTop(on, "floating");
		setState({ ...current, keepOnTop: on });
	}

	function openRoom(request: StudioRoomRequest): void {
		const mainShell = deps.mainShell();
		// No main window left: nothing to open the room in, and focusing would open a new window.
		if (!mainShell || mainShell.isDestroyed()) return;
		mainShell.send(STUDIO_SHOW_ROOM_CHANNEL, request);
		deps.focusMainWindow();
	}

	function openSession(request: StudioSessionRequest): void {
		const mainShell = deps.mainShell();
		if (!mainShell || mainShell.isDestroyed()) return;
		mainShell.send(STUDIO_SHOW_SESSION_CHANNEL, request);
		deps.focusMainWindow();
	}

	function assertAllowedSender(event: IpcMainInvokeEvent): void {
		const sender = event.sender;
		if (deps.isTrustedShell(sender)) return;
		if (window && !window.isDestroyed() && window.webContents === sender) return;
		throw new AoError("STUDIO_WINDOW_UNTRUSTED_SENDER", "Studio window: untrusted sender");
	}

	deps.ipcMain.handle(STUDIO_POP_OUT_CHANNEL, (event, projectId: unknown) => {
		assertAllowedSender(event);
		popOut(projectIdArgument(projectId));
	});
	deps.ipcMain.handle(STUDIO_DOCK_BACK_CHANNEL, (event) => {
		assertAllowedSender(event);
		return dockBack();
	});
	deps.ipcMain.handle(STUDIO_FOCUS_CHANNEL, (event) => {
		assertAllowedSender(event);
		focus();
	});
	deps.ipcMain.handle(STUDIO_SET_KEEP_ON_TOP_CHANNEL, (event, on: unknown) => {
		assertAllowedSender(event);
		setKeepOnTop(booleanArgument(on));
	});
	deps.ipcMain.handle(STUDIO_OPEN_ROOM_CHANNEL, (event, request: unknown) => {
		assertAllowedSender(event);
		openRoom(roomRequestArgument(request));
	});
	deps.ipcMain.handle(STUDIO_OPEN_SESSION_CHANNEL, (event, request: unknown) => {
		assertAllowedSender(event);
		openSession(sessionRequestArgument(request));
	});
	deps.ipcMain.handle(STUDIO_STATE_CHANNEL, (event) => {
		assertAllowedSender(event);
		return current;
	});

	return {
		popOut,
		dockBack,
		focus,
		setKeepOnTop,
		openRoom,
		openSession,
		state: () => current,
		isStudioWebContents: (sender) => window !== null && !window.isDestroyed() && window.webContents === sender,
	};
}
