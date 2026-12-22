// Fork addition (Map). Single pop-out Map window in Electron main,
// built on the shared popout-window shell.

import { type BaseWindow, type IpcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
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
import { openCodemapFileInEditor, type CodemapOpenDeps } from "./codemap-open";
import { createPopOutWindowShell } from "./popout-window";
import type { WindowMaterial } from "../shared/window-material";
import { type DisplayWorkArea } from "./window-state";

const DEFAULT_WIDTH = 1440;
const DEFAULT_HEIGHT = 900;
const MIN_SIZE = { minWidth: 800, minHeight: 500 };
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
	windowMaterial?: () => WindowMaterial;
};

export type MapWindowController = {
	popOut(projectId: string): void;
	dockBack(): Promise<void>;
	focus(): void;
	setKeepOnTop(on: boolean): void;
	syncMaterial(material: WindowMaterial, opaqueBackgroundColor?: string): void;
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
	const { projectId, checkout, filePath, line } = value as Record<string, unknown>;
	const safeProject = requireProjectId(projectId);
	if (checkout !== undefined && (typeof checkout !== "string" || checkout.length === 0 || checkout.length > MAX_ID_LENGTH)) {
		throw new AoError("MAP_WINDOW_INVALID_CHECKOUT", "Map window: invalid checkout id");
	}
	if (typeof filePath !== "string" || filePath.length === 0 || filePath.length > MAX_PATH_LENGTH) {
		throw new AoError("MAP_WINDOW_INVALID_FILE_PATH", "Map window: invalid file path");
	}
	if (line !== undefined && (typeof line !== "number" || !Number.isInteger(line) || line < 0)) {
		throw new AoError("MAP_WINDOW_INVALID_LINE", "Map window: invalid line number");
	}
	return {
		projectId: safeProject,
		...(checkout !== undefined ? { checkout } : {}),
		filePath,
		...(line !== undefined ? { line } : {}),
	};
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
	let current: MapWindowState = NO_MAP_WINDOW;

	const popOutShell = createPopOutWindowShell({
		title: "Map",
		defaultWidth: DEFAULT_WIDTH,
		defaultHeight: DEFAULT_HEIGHT,
		minSize: MIN_SIZE,
		mainClosedErrorCode: "MAP_WINDOW_MAIN_CLOSED",
		mainClosedErrorMessage: "Map window: the main window is not open",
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
		onClosed: () => setState(NO_MAP_WINDOW),
	});

	function setState(next: MapWindowState): void {
		if (next.projectId === current.projectId && next.keepOnTop === current.keepOnTop) return;
		current = next;
		popOutShell.broadcast(MAP_CHANGED_CHANNEL, current);
	}

	function pageUrl(projectId: string): string {
		const url = new URL(MAP_WINDOW_PAGE, deps.rendererUrl());
		url.hash = mapWindowHash(projectId);
		return url.href;
	}

	function popOut(projectId: string): void {
		const win = popOutShell.window();
		if (!win) {
			popOutShell.open(pageUrl(projectId));
			setState({ projectId, keepOnTop: false });
			return;
		}
		if (current.projectId !== projectId) {
			void win.webContents.loadURL(pageUrl(projectId)).catch(() => undefined);
			setState({ ...current, projectId });
		}
		popOutShell.bringForward();
	}

	function dockBack(): Promise<void> {
		const projectId = current.projectId;
		if (projectId === null) return Promise.resolve();
		return popOutShell.closeAndNotifyMain(() => {
			const mainShell = deps.mainShell();
			if (mainShell && !mainShell.isDestroyed()) {
				mainShell.send(MAP_DOCKED_BACK_CHANNEL, projectId);
			}
		});
	}

	function focus(): void {
		popOutShell.bringForward();
	}

	function setKeepOnTop(on: boolean): void {
		if (!popOutShell.setKeepOnTop(on)) return;
		setState({ ...current, keepOnTop: on });
	}

	function openRoom(request: MapOpenRoomRequest): void {
		popOutShell.sendToMainShell(MAP_SHOW_ROOM_CHANNEL, request);
	}

	function assertAllowedSender(event: IpcMainInvokeEvent): void {
		const sender = event.sender;
		if (deps.isTrustedShell(sender) || popOutShell.isPopOutWebContents(sender)) return;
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
		syncMaterial: (material, opaqueBackgroundColor) => popOutShell.syncMaterial(material, opaqueBackgroundColor),
		openRoom,
		state: () => current,
		isMapWebContents: (sender) => popOutShell.isPopOutWebContents(sender),
	};
}
