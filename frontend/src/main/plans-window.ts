// Fork addition (Plans). Single pop-out Plans window in Electron main:
// one window at most, saves/restores bounds under userData/plans, supports
// Keep on top and Dock back, and relays session/board/room/studio opens to main.

import { BrowserWindow, shell, type BaseWindow, type IpcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import { AoError } from "../../../packages/shared/telemetry/ao-error";
import {
	NO_PLANS_WINDOW,
	PLANS_CHANGED_CHANNEL,
	PLANS_DOCK_BACK_CHANNEL,
	PLANS_DOCKED_BACK_CHANNEL,
	PLANS_FOCUS_CHANNEL,
	PLANS_OPEN_TARGET_CHANNEL,
	PLANS_POP_OUT_CHANNEL,
	PLANS_SET_KEEP_ON_TOP_CHANNEL,
	PLANS_SHOW_TARGET_CHANNEL,
	PLANS_STATE_CHANNEL,
	PLANS_WINDOW_PAGE,
	plansWindowHash,
	type PlansNavTarget,
	type PlansWindowState,
} from "../shared/plans-window";
import { MAC_TRAFFIC_LIGHT_ROW_HEIGHT, MAC_WINDOW_BUTTON_RADIUS, MAC_WINDOW_BUTTON_X } from "../shared/window-chrome";
import { isAllowedAppExternalURL } from "./external-open";
import { captureWindowState, readWindowState, resolveRestoredWindowState, writeWindowState, type DisplayWorkArea } from "./window-state";

const DEFAULT_WIDTH = 1240;
const DEFAULT_HEIGHT = 820;
const MIN_SIZE = { minWidth: 680, minHeight: 420 };
const SHOW_FALLBACK_MS = 2_500;
const MAX_ID_LENGTH = 256;

export type PlansWindowDeps = {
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
	platform?: NodeJS.Platform;
};

export type PlansWindowController = {
	popOut(planId?: string): void;
	dockBack(planId?: string): Promise<void>;
	focus(): void;
	setKeepOnTop(on: boolean): void;
	openTarget(target: PlansNavTarget): void;
	state(): PlansWindowState;
	isPlansWebContents(sender: WebContents): boolean;
};

function optionalIdArgument(value: unknown): string | undefined {
	if (value === undefined || value === null || value === "") return undefined;
	if (typeof value !== "string" || value.length > MAX_ID_LENGTH) {
		throw new AoError("PLANS_WINDOW_INVALID_ID", "Plans window: invalid plan id");
	}
	return value;
}

function requiredId(value: unknown, field: string): string {
	if (typeof value !== "string" || value.length === 0 || value.length > MAX_ID_LENGTH) {
		throw new AoError("PLANS_WINDOW_INVALID_TARGET", `Plans window: invalid ${field}`);
	}
	return value;
}

function parseNavTarget(value: unknown): PlansNavTarget {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new AoError("PLANS_WINDOW_INVALID_TARGET", "Plans window: invalid navigation target");
	}
	const raw = value as Record<string, unknown>;
	switch (raw.kind) {
		case "session":
			return { kind: "session", projectId: requiredId(raw.projectId, "projectId"), sessionId: requiredId(raw.sessionId, "sessionId") };
		case "board":
			return { kind: "board", projectId: requiredId(raw.projectId, "projectId") };
		case "room":
			return { kind: "room", projectId: requiredId(raw.projectId, "projectId"), jobId: requiredId(raw.jobId, "jobId") };
		case "studio":
			return { kind: "studio", projectId: requiredId(raw.projectId, "projectId") };
		default:
			throw new AoError("PLANS_WINDOW_INVALID_TARGET", "Plans window: unsupported target kind");
	}
}

export function registerPlansWindow(deps: PlansWindowDeps): PlansWindowController {
	const platform = deps.platform ?? process.platform;
	let win: BrowserWindow | null = null;
	let firstShow: (() => void) | null = null;
	let current: PlansWindowState = NO_PLANS_WINDOW;

	function setState(next: PlansWindowState): void {
		if (next.open === current.open && next.planId === current.planId && next.keepOnTop === current.keepOnTop) return;
		current = next;
		const targets = new Set<WebContents>(deps.shells());
		if (win && !win.isDestroyed()) targets.add(win.webContents);
		for (const contents of targets) {
			if (!contents.isDestroyed()) contents.send(PLANS_CHANGED_CHANNEL, current);
		}
	}

	function pageUrl(planId?: string): string {
		const url = new URL(PLANS_WINDOW_PAGE, deps.rendererUrl());
		url.hash = plansWindowHash(planId);
		return url.href;
	}

	function bringForward(target: BrowserWindow): void {
		if (target.isMinimized()) target.restore();
		if (firstShow) firstShow();
		else target.show();
		target.focus();
	}

	function open(planId?: string): void {
		const main = deps.mainWindow();
		if (!main || main.isDestroyed()) {
			throw new AoError("PLANS_WINDOW_MAIN_CLOSED", "Plans window: the main window is not open");
		}
		const restored = resolveRestoredWindowState(readWindowState(deps.stateDir), deps.displays(), MIN_SIZE);
		const opened = new BrowserWindow({
			title: "Plans",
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
			setState(NO_PLANS_WINDOW);
		};
		opened.on("close", () => {
			if (win === opened) writeWindowState(deps.stateDir, captureWindowState(opened));
			release();
		});
		opened.once("closed", release);

		setState({ open: true, planId: planId ?? null, keepOnTop: false });
		void contents.loadURL(pageUrl(planId)).catch(() => undefined);
	}

	function popOut(planId?: string): void {
		if (!win) {
			open(planId);
			return;
		}
		if (planId && current.planId !== planId) {
			void win.webContents.loadURL(pageUrl(planId)).catch(() => undefined);
			setState({ ...current, planId });
		}
		bringForward(win);
	}

	function dockBack(planId?: string): Promise<void> {
		const closing = win;
		const targetPlanId = planId ?? current.planId;
		if (!closing) return Promise.resolve();
		return new Promise((resolve) => {
			closing.once("closed", () => {
				const mainShell = deps.mainShell();
				if (mainShell && !mainShell.isDestroyed()) {
					mainShell.send(PLANS_DOCKED_BACK_CHANNEL, targetPlanId ?? null);
				}
				deps.focusMainWindow();
				resolve();
			});
			closing.close();
		});
	}

	function focus(): void {
		if (win && !win.isDestroyed()) bringForward(win);
	}

	function setKeepOnTop(on: boolean): void {
		if (!win || win.isDestroyed()) return;
		win.setAlwaysOnTop(on, platform === "darwin" ? "floating" : "normal");
		setState({ ...current, keepOnTop: on });
	}

	function openTarget(target: PlansNavTarget): void {
		const mainShell = deps.mainShell();
		if (mainShell && !mainShell.isDestroyed()) {
			mainShell.send(PLANS_SHOW_TARGET_CHANNEL, target);
		}
		deps.focusMainWindow();
	}

	function isPlansWebContents(sender: WebContents): boolean {
		return Boolean(win && !win.isDestroyed() && win.webContents === sender);
	}

	function assertTrusted(event: IpcMainInvokeEvent): void {
		if (!deps.isTrustedShell(event.sender) && !isPlansWebContents(event.sender)) {
			throw new AoError("PLANS_WINDOW_UNTRUSTED", "Plans window: untrusted caller");
		}
	}

	deps.ipcMain.handle(PLANS_POP_OUT_CHANNEL, (event, planId: unknown) => {
		assertTrusted(event);
		popOut(optionalIdArgument(planId));
	});
	deps.ipcMain.handle(PLANS_DOCK_BACK_CHANNEL, (event, planId: unknown) => {
		assertTrusted(event);
		return dockBack(optionalIdArgument(planId));
	});
	deps.ipcMain.handle(PLANS_FOCUS_CHANNEL, (event) => {
		assertTrusted(event);
		focus();
	});
	deps.ipcMain.handle(PLANS_SET_KEEP_ON_TOP_CHANNEL, (event, on: unknown) => {
		assertTrusted(event);
		if (typeof on !== "boolean") {
			throw new AoError("PLANS_WINDOW_INVALID_KEEP_ON_TOP", "Plans window: invalid keep on top value");
		}
		setKeepOnTop(on);
	});
	deps.ipcMain.handle(PLANS_STATE_CHANNEL, (event) => {
		assertTrusted(event);
		return current;
	});
	deps.ipcMain.handle(PLANS_OPEN_TARGET_CHANNEL, (event, target: unknown) => {
		assertTrusted(event);
		openTarget(parseNavTarget(target));
	});

	return {
		popOut,
		dockBack,
		focus,
		setKeepOnTop,
		openTarget,
		state: () => current,
		isPlansWebContents,
	};
}
