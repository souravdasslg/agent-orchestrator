// Fork addition (Map): explicit IPC allowlist for the popped-out Map window.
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
import { createPopOutIpcGuard, subscribePopOutChannel } from "./popout-ipc";
import type { StudioBridgeIpc } from "./studio-ipc-allowlist";

export function createMapBridge(ipc: StudioBridgeIpc): AoMapBridge {
	return {
		popOut: (projectId) => ipc.invoke(MAP_POP_OUT_CHANNEL, projectId) as Promise<void>,
		dockBack: () => ipc.invoke(MAP_DOCK_BACK_CHANNEL) as Promise<void>,
		focus: () => ipc.invoke(MAP_FOCUS_CHANNEL) as Promise<void>,
		setKeepOnTop: (on) => ipc.invoke(MAP_SET_KEEP_ON_TOP_CHANNEL, on) as Promise<void>,
		state: () => ipc.invoke(MAP_STATE_CHANNEL) as Promise<MapWindowState>,
		onChange: (listener) => subscribePopOutChannel<MapWindowState>(ipc, MAP_CHANGED_CHANNEL, listener),
		onDockedBack: (listener) => subscribePopOutChannel<string>(ipc, MAP_DOCKED_BACK_CHANNEL, listener),
		openFile: (request: MapOpenFileRequest) => ipc.invoke(MAP_OPEN_FILE_CHANNEL, request) as Promise<void>,
		openRoom: (request: MapOpenRoomRequest) => ipc.invoke(MAP_OPEN_ROOM_CHANNEL, request) as Promise<void>,
		onShowRoom: (listener) => subscribePopOutChannel<MapOpenRoomRequest>(ipc, MAP_SHOW_ROOM_CHANNEL, listener),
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

export function createMapIpcGuard(ipc: StudioBridgeIpc): StudioBridgeIpc {
	return createPopOutIpcGuard(ipc, {
		invokeAllowlist: MAP_POPOUT_INVOKE_ALLOWLIST,
		listenAllowlist: MAP_POPOUT_LISTEN_ALLOWLIST,
		errorCode: "MAP_POPOUT_IPC_DENIED",
		label: "Map pop-out",
	});
}
