// Fork addition (Plans). Single pop-out Plans window in Electron main,
// built on the shared popout-window shell.

import { type BaseWindow, type IpcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import { AoError } from "../../../packages/shared/telemetry/ao-error";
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
	PLANS_WINDOW_PAGE,
	plansWindowHash,
	type PlansNavTarget,
	type PlansWindowState,
} from "../shared/plans-window";
import { createPopOutWindowShell } from "./popout-window";
import type { WindowMaterial } from "../shared/window-material";
import { type DisplayWorkArea } from "./window-state";

const DEFAULT_WIDTH = 1240;
const DEFAULT_HEIGHT = 820;
const MIN_SIZE = { minWidth: 680, minHeight: 420 };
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
	windowMaterial?: () => WindowMaterial;
};

export type PlansWindowController = {
	popOut(planId?: string): void;
	dockBack(planId?: string): Promise<void>;
	setKeepOnTop(on: boolean): void;
	syncMaterial(material: WindowMaterial, opaqueBackgroundColor?: string): void;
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
	let current: PlansWindowState = NO_PLANS_WINDOW;

	const shell = createPopOutWindowShell({
		title: "Plans",
		defaultWidth: DEFAULT_WIDTH,
		defaultHeight: DEFAULT_HEIGHT,
		minSize: MIN_SIZE,
		mainClosedErrorCode: "PLANS_WINDOW_MAIN_CLOSED",
		mainClosedErrorMessage: "Plans window: the main window is not open",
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
		onClosed: () => setState(NO_PLANS_WINDOW),
	});

	function setState(next: PlansWindowState): void {
		if (next.open === current.open && next.planId === current.planId && next.keepOnTop === current.keepOnTop) return;
		current = next;
		shell.broadcast(PLANS_CHANGED_CHANNEL, current);
	}

	function pageUrl(planId?: string): string {
		const url = new URL(PLANS_WINDOW_PAGE, deps.rendererUrl());
		url.hash = plansWindowHash(planId);
		return url.href;
	}

	function popOut(planId?: string): void {
		const win = shell.window();
		if (!win) {
			shell.open(pageUrl(planId));
			setState({ open: true, planId: planId ?? null, keepOnTop: false });
			return;
		}
		if (planId && current.planId !== planId) {
			void win.webContents.loadURL(pageUrl(planId)).catch(() => undefined);
			setState({ ...current, planId });
		}
		shell.bringForward();
	}

	function dockBack(planId?: string): Promise<void> {
		const targetPlanId = planId ?? current.planId;
		return shell.closeAndNotifyMain(() => {
			const mainShell = deps.mainShell();
			if (mainShell && !mainShell.isDestroyed()) {
				mainShell.send(PLANS_DOCKED_BACK_CHANNEL, targetPlanId ?? null);
			}
		});
	}

	function setKeepOnTop(on: boolean): void {
		if (!shell.setKeepOnTop(on)) return;
		setState({ ...current, keepOnTop: on });
	}

	function openTarget(target: PlansNavTarget): void {
		shell.sendToMainShell(PLANS_SHOW_TARGET_CHANNEL, target);
	}

	function isPlansWebContents(sender: WebContents): boolean {
		return shell.isPopOutWebContents(sender);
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
		setKeepOnTop,
		syncMaterial: (material, opaqueBackgroundColor) => shell.syncMaterial(material, opaqueBackgroundColor),
		openTarget,
		state: () => current,
		isPlansWebContents,
	};
}
