// Fork addition (Crew/Plans). Shared single pop-out BrowserWindow lifecycle in
// Electron main: restores/saves bounds, enforces external-link and navigation
// guards, closes with the main window, applies consistent Keep-on-top level,
// and guards main-window focus so docking/relaying never spawns a closed main window.

import { BrowserWindow, shell, type BaseWindow, type WebContents } from "electron";
import { AoError } from "../../../packages/shared/telemetry/ao-error";
import { MAC_TRAFFIC_LIGHT_ROW_HEIGHT, MAC_WINDOW_BUTTON_RADIUS, MAC_WINDOW_BUTTON_X } from "../shared/window-chrome";
import type { WindowMaterial } from "../shared/window-material";
import { isAllowedAppExternalURL } from "./external-open";
import { applyNativeWindowMaterial, popOutWindowMaterialOptions } from "./window-material";
import { captureWindowState, readWindowState, resolveRestoredWindowState, writeWindowState, type DisplayWorkArea } from "./window-state";

const SHOW_FALLBACK_MS = 2_500;

export interface PopOutShellDeps {
	title: string;
	defaultWidth: number;
	defaultHeight: number;
	minSize: { minWidth: number; minHeight: number };
	mainClosedErrorCode: string;
	mainClosedErrorMessage: string;
	preload: string;
	stateDir: string;
	displays: () => readonly DisplayWorkArea[];
	isDev: boolean;
	backgroundColor: string;
	mainWindow: () => BaseWindow | null;
	mainShell: () => WebContents | null;
	focusMainWindow: () => void;
	shells: () => Iterable<WebContents>;
	platform: NodeJS.Platform;
	windowMaterial?: () => WindowMaterial;
	onClosed: () => void;
}

export interface PopOutShell {
	window(): BrowserWindow | null;
	open(url: string): BrowserWindow;
	bringForward(): void;
	setKeepOnTop(on: boolean): boolean;
	syncMaterial(material: WindowMaterial, opaqueBackgroundColor?: string): void;
	closeAndNotifyMain(onAfterClose: () => void): Promise<void>;
	sendToMainShell(channel: string, payload: unknown): boolean;
	broadcast(channel: string, payload: unknown): void;
	isPopOutWebContents(sender: WebContents): boolean;
}

export function createPopOutWindowShell(deps: PopOutShellDeps): PopOutShell {
	let win: BrowserWindow | null = null;
	let winTransparent = false;
	let firstShow: (() => void) | null = null;

	function bringForward(): void {
		if (!win || win.isDestroyed()) return;
		if (win.isMinimized()) win.restore();
		if (firstShow) firstShow();
		else win.show();
		win.focus();
	}

	function open(url: string): BrowserWindow {
		const main = deps.mainWindow();
		if (!main || main.isDestroyed()) {
			throw new AoError(deps.mainClosedErrorCode, deps.mainClosedErrorMessage);
		}
		const restored = resolveRestoredWindowState(readWindowState(deps.stateDir), deps.displays(), deps.minSize);
		const material = deps.windowMaterial?.() ?? "solid";
		const materialOptions = popOutWindowMaterialOptions(deps.platform, material, deps.backgroundColor);
		winTransparent = deps.platform === "darwin" && material !== "solid";
		const opened = new BrowserWindow({
			title: deps.title,
			width: restored?.bounds.width ?? deps.defaultWidth,
			height: restored?.bounds.height ?? deps.defaultHeight,
			...(restored ? { x: restored.bounds.x, y: restored.bounds.y } : {}),
			...deps.minSize,
			...materialOptions,
			show: false,
			...(deps.platform === "darwin"
				? {
						titleBarStyle: "hiddenInset" as const,
						trafficLightPosition: {
							x: MAC_WINDOW_BUTTON_X,
							y: MAC_TRAFFIC_LIGHT_ROW_HEIGHT / 2 - MAC_WINDOW_BUTTON_RADIUS,
						},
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
		if (deps.platform !== "darwin") opened.removeMenu();
		opened.on("page-title-updated", (event) => event.preventDefault());
		contents.setWindowOpenHandler(({ url: nextUrl }) => {
			if (isAllowedAppExternalURL(nextUrl)) void shell.openExternal(nextUrl).catch(() => undefined);
			return { action: "deny" };
		});
		contents.on("will-navigate", (event, nextUrl) => {
			if (nextUrl !== contents.getURL()) event.preventDefault();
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
			deps.onClosed();
		};
		opened.on("close", () => {
			if (win === opened) writeWindowState(deps.stateDir, captureWindowState(opened));
			release();
		});
		opened.once("closed", release);

		void contents.loadURL(url).catch(() => undefined);
		return opened;
	}

	function setKeepOnTop(on: boolean): boolean {
		if (!win || win.isDestroyed()) return false;
		win.setAlwaysOnTop(on, "floating");
		return true;
	}

	function syncMaterial(material: WindowMaterial, opaqueBackgroundColor = deps.backgroundColor): void {
		if (!win || win.isDestroyed()) return;
		applyNativeWindowMaterial(win, {
			platform: deps.platform,
			transparent: winTransparent,
			material,
			opaqueBackgroundColor,
		});
	}

	function closeAndNotifyMain(onAfterClose: () => void): Promise<void> {
		const closing = win;
		if (!closing) return Promise.resolve();
		return new Promise((resolve) => {
			closing.once("closed", () => {
				const mainShell = deps.mainShell();
				// No main window left: nothing to show, and focusing would open a new window.
				if (mainShell && !mainShell.isDestroyed()) {
					onAfterClose();
					deps.focusMainWindow();
				}
				resolve();
			});
			closing.close();
		});
	}

	function sendToMainShell(channel: string, payload: unknown): boolean {
		const mainShell = deps.mainShell();
		// No main window left: nothing to open in, and focusing would open a new window.
		if (!mainShell || mainShell.isDestroyed()) return false;
		mainShell.send(channel, payload);
		deps.focusMainWindow();
		return true;
	}

	function broadcast(channel: string, payload: unknown): void {
		const targets = new Set<WebContents>(deps.shells());
		if (win && !win.isDestroyed()) targets.add(win.webContents);
		for (const contents of targets) {
			if (!contents.isDestroyed()) contents.send(channel, payload);
		}
	}

	function isPopOutWebContents(sender: WebContents): boolean {
		return Boolean(win && !win.isDestroyed() && win.webContents === sender);
	}

	return {
		window: () => win,
		open,
		bringForward,
		setKeepOnTop,
		syncMaterial,
		closeAndNotifyMain,
		sendToMainShell,
		broadcast,
		isPopOutWebContents,
	};
}
