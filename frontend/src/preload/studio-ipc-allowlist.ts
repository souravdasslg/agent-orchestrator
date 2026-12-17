// Fork addition (Crew): explicit IPC allowlist for the popped-out Studio window.
// Main-window-only IPC (analytics opt-out, telemetry policy, cloud sign-in,
// native theme changes, daemon lifecycle) is blocked so the pop-out cannot
// mutate or trigger main-window-only runtime state.

import type { IpcRendererEvent } from "electron";
import { AoError } from "../../../packages/shared/telemetry/ao-error";
import type { DaemonStatus } from "../shared/daemon-status";
import type { UiSettings } from "../main/ui-settings";
import { CREW_APPROVAL_SECRET_CHANNEL } from "../shared/crew-approval";
import {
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
	type AoStudioBridge,
	type StudioRoomRequest,
	type StudioSessionRequest,
	type StudioWindowState,
} from "../shared/studio-window";

export interface StudioBridgeIpc {
	invoke(channel: string, ...args: unknown[]): Promise<unknown>;
	on(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void): void;
	off(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void): void;
}

/** Builds window.aoStudio over an IPC surface (full ipcRenderer in main, allowlisted guard in pop-out). */
export function createStudioBridge(ipc: StudioBridgeIpc): AoStudioBridge {
	function listen<T>(channel: string, listener: (value: T) => void): () => void {
		const wrapped = (_event: IpcRendererEvent, value: unknown) => listener(value as T);
		ipc.on(channel, wrapped);
		return () => {
			ipc.off(channel, wrapped);
		};
	}

	return {
		popOut: (projectId) => ipc.invoke(STUDIO_POP_OUT_CHANNEL, projectId) as Promise<void>,
		dockBack: () => ipc.invoke(STUDIO_DOCK_BACK_CHANNEL) as Promise<void>,
		focus: () => ipc.invoke(STUDIO_FOCUS_CHANNEL) as Promise<void>,
		setKeepOnTop: (on) => ipc.invoke(STUDIO_SET_KEEP_ON_TOP_CHANNEL, on) as Promise<void>,
		state: () => ipc.invoke(STUDIO_STATE_CHANNEL) as Promise<StudioWindowState>,
		onChange: (listener) => listen<StudioWindowState>(STUDIO_CHANGED_CHANNEL, listener),
		onDockedBack: (listener) => listen<string>(STUDIO_DOCKED_BACK_CHANNEL, listener),
		openRoom: (request) => ipc.invoke(STUDIO_OPEN_ROOM_CHANNEL, request) as Promise<void>,
		onShowRoom: (listener) => listen<StudioRoomRequest>(STUDIO_SHOW_ROOM_CHANNEL, listener),
		openSession: (request) => ipc.invoke(STUDIO_OPEN_SESSION_CHANNEL, request) as Promise<void>,
		onShowSession: (listener) => listen<StudioSessionRequest>(STUDIO_SHOW_SESSION_CHANNEL, listener),
	};
}

/** Exact invoke channels the popped-out Studio window is permitted to call. */
export const STUDIO_POPOUT_INVOKE_ALLOWLIST = [
	STUDIO_POP_OUT_CHANNEL,
	STUDIO_DOCK_BACK_CHANNEL,
	STUDIO_FOCUS_CHANNEL,
	STUDIO_SET_KEEP_ON_TOP_CHANNEL,
	STUDIO_STATE_CHANNEL,
	STUDIO_OPEN_ROOM_CHANNEL,
	STUDIO_OPEN_SESSION_CHANNEL,
	CREW_APPROVAL_SECRET_CHANNEL,
	"daemon:getStatus",
	"uiSettings:get",
	"app:openExternal",
	"clipboard:writeText",
	"clipboard:writeImage",
	"chatImage:fetch",
	"chatImage:save",
] as const;

/** Exact main-to-renderer event channels the popped-out Studio window may listen on. */
export const STUDIO_POPOUT_LISTEN_ALLOWLIST = [
	STUDIO_CHANGED_CHANNEL,
	STUDIO_DOCKED_BACK_CHANNEL,
	STUDIO_SHOW_ROOM_CHANNEL,
	STUDIO_SHOW_SESSION_CHANNEL,
	"daemon:status",
] as const;

const ALLOWED_INVOKE_SET = new Set<string>(STUDIO_POPOUT_INVOKE_ALLOWLIST);
const ALLOWED_LISTEN_SET = new Set<string>(STUDIO_POPOUT_LISTEN_ALLOWLIST);

export function isStudioPopoutInvokeAllowed(channel: string): boolean {
	return ALLOWED_INVOKE_SET.has(channel);
}

export function isStudioPopoutListenAllowed(channel: string): boolean {
	return ALLOWED_LISTEN_SET.has(channel);
}

export function createStudioIpcGuard(ipc: StudioBridgeIpc): StudioBridgeIpc {
	return {
		invoke(channel: string, ...args: unknown[]) {
			if (!ALLOWED_INVOKE_SET.has(channel)) {
				return Promise.reject(new AoError("STUDIO_POPOUT_IPC_DENIED", `Studio pop-out IPC invoke channel not allowed: ${channel}`));
			}
			return ipc.invoke(channel, ...args);
		},
		on(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void) {
			if (!ALLOWED_LISTEN_SET.has(channel)) {
				throw new AoError("STUDIO_POPOUT_IPC_DENIED", `Studio pop-out IPC listen channel not allowed: ${channel}`);
			}
			ipc.on(channel, listener);
		},
		off(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void) {
			if (!ALLOWED_LISTEN_SET.has(channel)) {
				throw new AoError("STUDIO_POPOUT_IPC_DENIED", `Studio pop-out IPC listen channel not allowed: ${channel}`);
			}
			ipc.off(channel, listener);
		},
	};
}

const noop = () => undefined;
const noopUnsub = () => () => undefined;
const blocked = (name: string) => () => Promise.reject(new AoError("STUDIO_POPOUT_IPC_BLOCKED", `Studio pop-out blocked main-window-only IPC: ${name}`));

/**
 * Scoped window.ao bridge exposed inside the popped-out Studio window.
 * Only the allowlisted IPC channels reach ipcRenderer; main-window-only APIs
 * (telemetry, cloud, theme, updater, notifications, daemon control, uiSettings.set)
 * reject without calling IPC; passive UI hooks used by shared panels are safe no-ops.
 */
export function createStudioWindowAoBridge(guard: StudioBridgeIpc) {
	return {
		app: {
			openExternal: (url: string) => guard.invoke("app:openExternal", url) as Promise<void>,
			getVersion: async () => "0.0.0-studio",
			getPathForFile: () => "",
			onOpenFolderPath: noopUnsub,
			onOpenSessionDeepLink: noopUnsub,
			onNewSessionShortcut: noopUnsub,
			onKeyboardShortcutsHelp: noopUnsub,
			onQuitConfirmRequest: noopUnsub,
			resolveQuitConfirm: noop,
			onExitFeedbackRequest: noopUnsub,
			onExitFeedbackSecondClose: noopUnsub,
			reportExitFeedback: noop,
			onNewShellTerminalShortcut: noopUnsub,
			onCloseShellTerminalShortcut: noopUnsub,
			setCloseShellTerminalShortcutEnabled: noop,
			setChatDraftRisk: noop,
			onOpenSettingsShortcut: noopUnsub,
			onPreviousSessionShortcut: noopUnsub,
			onNextSessionShortcut: noopUnsub,
			onPreviousTabShortcut: noopUnsub,
			onNextTabShortcut: noopUnsub,
			onShortcut: noopUnsub,
			onShortcutPressed: noopUnsub,
			reportSessionsShown: noop,
			setMenuAvailability: noop,
			onMenuAction: noopUnsub,
			onScrollPhase: noopUnsub,
		},
		daemon: {
			getStatus: () => guard.invoke("daemon:getStatus") as Promise<DaemonStatus>,
			start: blocked("daemon:start"),
			stop: blocked("daemon:stop"),
			restart: blocked("daemon:restart"),
			onStatus: (listener: (status: DaemonStatus) => void) => {
				const wrapped = (_event: IpcRendererEvent, status: unknown) => listener(status as DaemonStatus);
				guard.on("daemon:status", wrapped);
				return () => guard.off("daemon:status", wrapped);
			},
		},
		uiSettings: {
			get: () => guard.invoke("uiSettings:get") as Promise<UiSettings>,
			set: blocked("uiSettings:set"),
		},
		clipboard: {
			writeText: (text: string) => guard.invoke("clipboard:writeText", text) as Promise<void>,
			readText: blocked("clipboard:readText"),
			writeImage: (bytes: Uint8Array) => guard.invoke("clipboard:writeImage", bytes) as Promise<void>,
		},
		chatImage: {
			fetch: (url: string) => guard.invoke("chatImage:fetch", url) as Promise<{ bytes: Uint8Array; mimeType: string }>,
			save: (input: { name: string; bytes: Uint8Array }) => guard.invoke("chatImage:save", input) as Promise<boolean>,
		},
		terminal: {
			saveDroppedFile: blocked("terminal:saveDroppedFile"),
			setFocused: noop,
			onFontSizeShortcut: noopUnsub,
		},
		artifactZoom: { setEngaged: noop, onShortcut: noopUnsub },
		artifactEscape: { setArmed: noop, onEscape: noopUnsub },
		dictation: {
			start: async () => false,
			stop: async () => undefined,
			cancel: async () => undefined,
			onEvent: noopUnsub,
		},
		awake: { pushes: false, onState: noopUnsub },
		window: {
			getZoomFactor: async () => 1,
			onZoomFactor: noopUnsub,
			isMaximized: async () => false,
			onMaximized: noopUnsub,
			isFullScreen: async () => false,
			onFullScreen: noopUnsub,
			isFocused: async () => (typeof document !== "undefined" ? document.hasFocus() : true),
			onFocused: noopUnsub,
		},
		telemetry: {
			getPolicy: blocked("telemetry:getPolicy"),
			setEventsEnabled: blocked("telemetry:setEventsEnabled"),
			getAnalyticsOptOut: blocked("telemetry:getAnalyticsOptOut"),
			setAnalyticsOptOut: blocked("telemetry:setAnalyticsOptOut"),
			setCloudUser: blocked("telemetry:setCloudUser"),
			setPlan: blocked("telemetry:setPlan"),
			capture: blocked("telemetry:capture"),
			onPolicy: noopUnsub,
			onAnalyticsOptOut: noopUnsub,
			onClearQueues: noopUnsub,
		},
		theme: {
			set: blocked("theme:set"),
			systemAppearance: async () => "dark" as const,
			persistTerminal: blocked("theme:persistTerminal"),
			setWindowBackground: blocked("theme:setWindowBackground"),
			setWindowTranslucent: blocked("theme:setWindowTranslucent"),
			setWindowMaterial: blocked("theme:setWindowMaterial"),
			setInterfaceV2: blocked("theme:setInterfaceV2"),
		},
		cloud: {
			signIn: blocked("cloud:signIn"),
			signOut: blocked("cloud:signOut"),
			getAccount: blocked("cloud:getAccount"),
			onAccountChanged: noopUnsub,
		},
		notifications: {
			show: blocked("notifications:show"),
			onPlaySound: noopUnsub,
			reportSoundFailure: noop,
		},
		updater: {
			check: blocked("updater:check"),
			install: blocked("updater:install"),
			onStatus: noopUnsub,
		},
		sideChats: {
			capture: async () => undefined,
			getCloseState: async () => ({ version: 1, epoch: 0, sides: [] }),
			requestClose: async () => ({ accepted: false }),
			onCloseStateChanged: noopUnsub,
		},
	};
}
