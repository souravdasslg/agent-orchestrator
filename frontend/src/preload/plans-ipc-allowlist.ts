// Fork addition (Plans). Preload IPC helpers for window.aoPlans.

import type { IpcRendererEvent } from "electron";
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

type IpcLike = {
	invoke(channel: string, ...args: unknown[]): Promise<unknown>;
	on(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void): void;
	removeListener(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void): void;
};

export function createPlansBridge(ipc: IpcLike): AoPlansBridge {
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
