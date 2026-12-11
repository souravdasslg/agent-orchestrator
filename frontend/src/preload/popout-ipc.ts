// Fork addition (Crew/Plans/Map): shared preload IPC allowlist guard and event subscription helper
// used by popped-out feature windows (Plans, Map).

import type { IpcRendererEvent } from "electron";
import { AoError } from "../../../packages/shared/telemetry/ao-error";

export interface PopOutListenerIpc {
	invoke(channel: string, ...args: unknown[]): Promise<unknown>;
	on(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void): void;
	removeListener?(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void): void;
	off?(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void): void;
}

export function createPopOutIpcGuard<T extends PopOutListenerIpc>(
	ipc: T,
	opts: {
		invokeAllowlist: readonly string[];
		listenAllowlist: readonly string[];
		errorCode: string;
		label: string;
	},
): T {
	const allowedInvoke = new Set<string>(opts.invokeAllowlist);
	const allowedListen = new Set<string>(opts.listenAllowlist);
	const guardListen = (channel: string) => {
		if (!allowedListen.has(channel)) {
			throw new AoError(opts.errorCode, `${opts.label} IPC listen channel not allowed: ${channel}`);
		}
	};

	const guarded: PopOutListenerIpc = {
		invoke(channel: string, ...args: unknown[]) {
			if (!allowedInvoke.has(channel)) {
				return Promise.reject(new AoError(opts.errorCode, `${opts.label} IPC invoke channel not allowed: ${channel}`));
			}
			return ipc.invoke(channel, ...args);
		},
		on(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void) {
			guardListen(channel);
			ipc.on(channel, listener);
		},
		...(ipc.removeListener
			? {
					removeListener(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void) {
						guardListen(channel);
						ipc.removeListener!(channel, listener);
					},
				}
			: {}),
		...(ipc.off
			? {
					off(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void) {
						guardListen(channel);
						ipc.off!(channel, listener);
					},
				}
			: {}),
	};

	return guarded as T;
}

export function subscribePopOutChannel<T>(
	ipc: PopOutListenerIpc,
	channel: string,
	listener: (payload: T) => void,
): () => void {
	const wrapped = (_event: IpcRendererEvent, payload: unknown) => {
		listener(payload as T);
	};
	ipc.on(channel, wrapped);
	return () => {
		if (ipc.removeListener) ipc.removeListener(channel, wrapped);
		else ipc.off?.(channel, wrapped);
	};
}
