// Fork addition (Map): explicit IPC allowlist for the popped-out Map window.
import type { IpcRendererEvent } from "electron";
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
	type AoMapBridge,
	type MapOpenFileRequest,
	type MapOpenRoomRequest,
	type MapWindowState,
} from "../shared/map-window";
import type { StudioBridgeIpc } from "./studio-ipc-allowlist";

export function createMapBridge(ipc: StudioBridgeIpc): AoMapBridge {
	function listen<T>(channel: string, listener: (value: T) => void): () => void {
		const wrapped = (_event: IpcRendererEvent, value: unknown) => listener(value as T);
		ipc.on(channel, wrapped);
		return () => ipc.off(channel, wrapped);
	}

	return {
		popOut: (projectId) => ipc.invoke(MAP_POP_OUT_CHANNEL, projectId) as Promise<void>,
		dockBack: () => ipc.invoke(MAP_DOCK_BACK_CHANNEL) as Promise<void>,
		focus: () => ipc.invoke(MAP_FOCUS_CHANNEL) as Promise<void>,
		setKeepOnTop: (on) => ipc.invoke(MAP_SET_KEEP_ON_TOP_CHANNEL, on) as Promise<void>,
		state: () => ipc.invoke(MAP_STATE_CHANNEL) as Promise<MapWindowState>,
		onChange: (listener) => listen<MapWindowState>(MAP_CHANGED_CHANNEL, listener),
		onDockedBack: (listener) => listen<string>(MAP_DOCKED_BACK_CHANNEL, listener),
		openFile: (request: MapOpenFileRequest) => ipc.invoke(MAP_OPEN_FILE_CHANNEL, request) as Promise<void>,
		openRoom: (request: MapOpenRoomRequest) => ipc.invoke(MAP_OPEN_ROOM_CHANNEL, request) as Promise<void>,
		onShowRoom: (listener) => listen<MapOpenRoomRequest>(MAP_SHOW_ROOM_CHANNEL, listener),
	};
}

export const MAP_POPOUT_INVOKE_ALLOWLIST = [
	MAP_POP_OUT_CHANNEL,
	MAP_DOCK_BACK_CHANNEL,
	MAP_FOCUS_CHANNEL,
	MAP_SET_KEEP_ON_TOP_CHANNEL,
	MAP_STATE_CHANNEL,
	MAP_OPEN_FILE_CHANNEL,
	MAP_OPEN_ROOM_CHANNEL,
	"daemon:getStatus",
	"uiSettings:get",
	"app:openExternal",
	"clipboard:writeText",
] as const;

export const MAP_POPOUT_LISTEN_ALLOWLIST = [
	MAP_CHANGED_CHANNEL,
	MAP_DOCKED_BACK_CHANNEL,
	MAP_SHOW_ROOM_CHANNEL,
	"daemon:status",
] as const;

const ALLOWED_INVOKE = new Set<string>(MAP_POPOUT_INVOKE_ALLOWLIST);
const ALLOWED_LISTEN = new Set<string>(MAP_POPOUT_LISTEN_ALLOWLIST);

export function createMapIpcGuard(ipc: StudioBridgeIpc): StudioBridgeIpc {
	return {
		invoke(channel: string, ...args: unknown[]) {
			if (!ALLOWED_INVOKE.has(channel)) {
				return Promise.reject(new AoError("MAP_POPOUT_IPC_DENIED", `Map pop-out IPC invoke channel not allowed: ${channel}`));
			}
			return ipc.invoke(channel, ...args);
		},
		on(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void) {
			if (!ALLOWED_LISTEN.has(channel)) {
				throw new AoError("MAP_POPOUT_IPC_DENIED", `Map pop-out IPC listen channel not allowed: ${channel}`);
			}
			ipc.on(channel, listener);
		},
		off(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void) {
			if (!ALLOWED_LISTEN.has(channel)) {
				throw new AoError("MAP_POPOUT_IPC_DENIED", `Map pop-out IPC listen channel not allowed: ${channel}`);
			}
			ipc.off(channel, listener);
		},
	};
}
