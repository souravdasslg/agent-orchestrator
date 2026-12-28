// Fork addition (Crew). The Studio window: a second app window, one at most,
// that shows one project's crew at work, say on a second monitor. It loads the
// renderer's Studio page (studio.html), which starts none of the main window's
// runtimes. It closes with the main window and on quit, keeps its size and
// place between runs, and tells every app window when it opens, closes, moves
// to another project or changes Keep on top. It can also ask the main window
// to open a crew room or the start screen, and come forward.

import { type BaseWindow, type IpcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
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
import { createPopOutWindowShell } from "./popout-window";
import type { WindowMaterial } from "../shared/window-material";
import { type DisplayWorkArea } from "./window-state";

const DEFAULT_WIDTH = 1440;
const DEFAULT_HEIGHT = 900;
const MIN_SIZE = { minWidth: 640, minHeight: 400 };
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
	windowMaterial?: () => WindowMaterial;
};

export type StudioWindowController = {
	popOut(projectId: string): void;
	dockBack(): Promise<void>;
	focus(): void;
	setKeepOnTop(on: boolean): void;
	syncMaterial(material: WindowMaterial, opaqueBackgroundColor?: string): void;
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
	let current: StudioWindowState = NO_STUDIO_WINDOW;

	const popout = createPopOutWindowShell({
		title: "Studio",
		defaultWidth: DEFAULT_WIDTH,
		defaultHeight: DEFAULT_HEIGHT,
		minSize: MIN_SIZE,
		mainClosedErrorCode: "STUDIO_WINDOW_MAIN_CLOSED",
		mainClosedErrorMessage: "Studio window: the main window is not open",
		preload: deps.preload,
		stateDir: deps.stateDir,
		displays: deps.displays,
		isDev: deps.isDev,
		backgroundColor: deps.backgroundColor,
		mainWindow: deps.mainWindow,
		mainShell: deps.mainShell,
		focusMainWindow: deps.focusMainWindow,
		shells: deps.shells,
		platform,
		windowMaterial: deps.windowMaterial,
		onClosed: () => setState(NO_STUDIO_WINDOW),
	});

	function setState(next: StudioWindowState): void {
		if (next.projectId === current.projectId && next.keepOnTop === current.keepOnTop) return;
		current = next;
		popout.broadcast(STUDIO_CHANGED_CHANNEL, current);
	}

	function pageUrl(projectId: string): string {
		const url = new URL(STUDIO_WINDOW_PAGE, deps.rendererUrl());
		url.hash = studioWindowHash(projectId);
		return url.href;
	}

	function popOut(projectId: string): void {
		const win = popout.window();
		if (!win) {
			popout.open(pageUrl(projectId));
			setState({ projectId, keepOnTop: false });
			return;
		}
		if (current.projectId !== projectId) {
			// The page follows the new hash route; a load it supersedes rejects, which is fine.
			void win.webContents.loadURL(pageUrl(projectId)).catch(() => undefined);
			setState({ ...current, projectId });
		}
		popout.bringForward();
	}

	function dockBack(): Promise<void> {
		const projectId = current.projectId;
		if (projectId === null) return Promise.resolve();
		return popout.closeAndNotifyMain(() => {
			const mainShell = deps.mainShell();
			if (mainShell && !mainShell.isDestroyed()) {
				mainShell.send(STUDIO_DOCKED_BACK_CHANNEL, projectId);
			}
		});
	}

	function focus(): void {
		popout.bringForward();
	}

	function setKeepOnTop(on: boolean): void {
		if (!popout.setKeepOnTop(on)) return;
		setState({ ...current, keepOnTop: on });
	}

	function openRoom(request: StudioRoomRequest): void {
		popout.sendToMainShell(STUDIO_SHOW_ROOM_CHANNEL, request);
	}

	function openSession(request: StudioSessionRequest): void {
		popout.sendToMainShell(STUDIO_SHOW_SESSION_CHANNEL, request);
	}

	function assertAllowedSender(event: IpcMainInvokeEvent): void {
		const sender = event.sender;
		if (deps.isTrustedShell(sender)) return;
		if (popout.isPopOutWebContents(sender)) return;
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
		syncMaterial: (material, opaqueBackgroundColor) => popout.syncMaterial(material, opaqueBackgroundColor),
		openRoom,
		openSession,
		state: () => current,
		isStudioWebContents: (sender) => popout.isPopOutWebContents(sender),
	};
}
