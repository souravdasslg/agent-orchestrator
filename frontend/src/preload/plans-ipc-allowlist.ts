// Fork addition (Plans). Preload IPC helpers and minimal allowlist for the popped-out Plans window.

import type { IpcRendererEvent } from "electron";
import { AoError } from "../../../packages/shared/telemetry/ao-error";
import type { UiSettings } from "../main/ui-settings";
import { CREW_APPROVAL_SECRET_CHANNEL } from "../shared/crew-approval";
import type { DaemonStatus } from "../shared/daemon-status";
import {
	PLANS_CHANGED_CHANNEL,
	PLANS_DOCK_BACK_CHANNEL,
	PLANS_DOCKED_BACK_CHANNEL,
	PLANS_FOCUS_CHANNEL,
	PLANS_OPEN_TARGET_CHANNEL,
	PLANS_POP_OUT_CHANNEL,
	PLANS_SET_KEEP_ON_TOP_CHANNEL,
	PLANS_SHOW_TARGET_CHANNEL,
	PLANS_STATE_CHANNEL,
	type AoPlansBridge,
	type PlansNavTarget,
	type PlansWindowState,
} from "../shared/plans-window";

export interface PlansBridgeIpc {
	invoke(channel: string, ...args: unknown[]): Promise<unknown>;
	on(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void): void;
	removeListener(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void): void;
}

/** Exact invoke channels the popped-out Plans window is permitted to call. */
export const PLANS_POPOUT_INVOKE_ALLOWLIST = [
	PLANS_POP_OUT_CHANNEL,
	PLANS_DOCK_BACK_CHANNEL,
	PLANS_FOCUS_CHANNEL,
	PLANS_SET_KEEP_ON_TOP_CHANNEL,
	PLANS_STATE_CHANNEL,
	PLANS_OPEN_TARGET_CHANNEL,
	CREW_APPROVAL_SECRET_CHANNEL,
	"daemon:getStatus",
	"uiSettings:get",
] as const;

/** Exact main-to-renderer event channels the popped-out Plans window may listen on. */
export const PLANS_POPOUT_LISTEN_ALLOWLIST = [
	PLANS_CHANGED_CHANNEL,
	PLANS_DOCKED_BACK_CHANNEL,
	PLANS_SHOW_TARGET_CHANNEL,
	"daemon:status",
] as const;

const ALLOWED_INVOKE_SET = new Set<string>(PLANS_POPOUT_INVOKE_ALLOWLIST);
const ALLOWED_LISTEN_SET = new Set<string>(PLANS_POPOUT_LISTEN_ALLOWLIST);

export function createPlansIpcGuard(ipc: PlansBridgeIpc): PlansBridgeIpc {
	return {
		invoke(channel: string, ...args: unknown[]) {
			if (!ALLOWED_INVOKE_SET.has(channel)) {
				return Promise.reject(new AoError("PLANS_POPOUT_IPC_DENIED", `Plans pop-out IPC invoke channel not allowed: ${channel}`));
			}
			return ipc.invoke(channel, ...args);
		},
		on(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void) {
			if (!ALLOWED_LISTEN_SET.has(channel)) {
				throw new AoError("PLANS_POPOUT_IPC_DENIED", `Plans pop-out IPC listen channel not allowed: ${channel}`);
			}
			ipc.on(channel, listener);
		},
		removeListener(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void) {
			if (!ALLOWED_LISTEN_SET.has(channel)) {
				throw new AoError("PLANS_POPOUT_IPC_DENIED", `Plans pop-out IPC listen channel not allowed: ${channel}`);
			}
			ipc.removeListener(channel, listener);
		},
	};
}

export function createPlansBridge(ipc: PlansBridgeIpc): AoPlansBridge {
	const subscribe = <T,>(channel: string, listener: (payload: T) => void): (() => void) => {
		const handler = (_event: IpcRendererEvent, payload: unknown) => {
			listener(payload as T);
		};
		ipc.on(channel, handler);
		return () => ipc.removeListener(channel, handler);
	};

	return {
		popOut: (planId?: string) => ipc.invoke(PLANS_POP_OUT_CHANNEL, planId ?? "") as Promise<void>,
		dockBack: (planId?: string) => ipc.invoke(PLANS_DOCK_BACK_CHANNEL, planId ?? "") as Promise<void>,
		focus: () => ipc.invoke(PLANS_FOCUS_CHANNEL) as Promise<void>,
		setKeepOnTop: (on: boolean) => ipc.invoke(PLANS_SET_KEEP_ON_TOP_CHANNEL, on) as Promise<void>,
		state: () => ipc.invoke(PLANS_STATE_CHANNEL) as Promise<PlansWindowState>,
		onChange: (listener) => subscribe<PlansWindowState>(PLANS_CHANGED_CHANNEL, listener),
		onDockedBack: (listener) => subscribe<string | null>(PLANS_DOCKED_BACK_CHANNEL, listener),
		openTarget: (target: PlansNavTarget) => ipc.invoke(PLANS_OPEN_TARGET_CHANNEL, target) as Promise<void>,
		onShowTarget: (listener) => subscribe<PlansNavTarget>(PLANS_SHOW_TARGET_CHANNEL, listener),
	};
}

const blocked = (name: string) => () =>
	Promise.reject(new AoError("PLANS_POPOUT_IPC_BLOCKED", `Plans pop-out blocked main-window-only IPC: ${name}`));

/**
 * Minimal window.ao bridge exposed inside the popped-out Plans window:
 * only daemon status and read-only UI settings reach ipcRenderer.
 */
export function createPlansWindowAoBridge(guard: PlansBridgeIpc) {
	return {
		daemon: {
			getStatus: () => guard.invoke("daemon:getStatus") as Promise<DaemonStatus>,
			start: blocked("daemon:start"),
			stop: blocked("daemon:stop"),
			restart: blocked("daemon:restart"),
			onStatus: (listener: (status: DaemonStatus) => void) => {
				const wrapped = (_event: IpcRendererEvent, status: unknown) => listener(status as DaemonStatus);
				guard.on("daemon:status", wrapped);
				return () => guard.removeListener("daemon:status", wrapped);
			},
		},
		uiSettings: {
			get: () => guard.invoke("uiSettings:get") as Promise<UiSettings>,
			set: blocked("uiSettings:set"),
		},
	};
}
