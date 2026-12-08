// Fork addition (Crew). window.aoStudio: the Studio window's bridge to the main
// process, the same in the main window and the Studio window. Pops the Studio
// window out, docks it back, brings it forward, keeps it on top, opens a crew
// room in the main window, and hears about every change.

import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import {
	STUDIO_CHANGED_CHANNEL,
	STUDIO_DOCK_BACK_CHANNEL,
	STUDIO_DOCKED_BACK_CHANNEL,
	STUDIO_FOCUS_CHANNEL,
	STUDIO_OPEN_ROOM_CHANNEL,
	STUDIO_POP_OUT_CHANNEL,
	STUDIO_SET_KEEP_ON_TOP_CHANNEL,
	STUDIO_SHOW_ROOM_CHANNEL,
	STUDIO_STATE_CHANNEL,
	type AoStudioBridge,
	type StudioRoomRequest,
	type StudioWindowState,
} from "../shared/studio-window";

/** Listens on a main-to-renderer channel; returns the unsubscribe. */
function listen<T>(channel: string, listener: (value: T) => void): () => void {
	const wrapped = (_event: IpcRendererEvent, value: T) => listener(value);
	ipcRenderer.on(channel, wrapped);
	return () => {
		ipcRenderer.off(channel, wrapped);
	};
}

const bridge: AoStudioBridge = {
	popOut: (projectId) => ipcRenderer.invoke(STUDIO_POP_OUT_CHANNEL, projectId),
	dockBack: () => ipcRenderer.invoke(STUDIO_DOCK_BACK_CHANNEL),
	focus: () => ipcRenderer.invoke(STUDIO_FOCUS_CHANNEL),
	setKeepOnTop: (on) => ipcRenderer.invoke(STUDIO_SET_KEEP_ON_TOP_CHANNEL, on),
	state: () => ipcRenderer.invoke(STUDIO_STATE_CHANNEL) as Promise<StudioWindowState>,
	onChange: (listener) => listen<StudioWindowState>(STUDIO_CHANGED_CHANNEL, listener),
	onDockedBack: (listener) => listen<string>(STUDIO_DOCKED_BACK_CHANNEL, listener),
	openRoom: (request) => ipcRenderer.invoke(STUDIO_OPEN_ROOM_CHANNEL, request),
	onShowRoom: (listener) => listen<StudioRoomRequest>(STUDIO_SHOW_ROOM_CHANNEL, listener),
};

contextBridge.exposeInMainWorld("aoStudio", bridge);
