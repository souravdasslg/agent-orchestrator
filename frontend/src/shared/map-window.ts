// Fork addition (Map). The Map window contract between main, preload, and renderer:
// one popped-out Map window at most, plus line-aware open-in-editor IPC.

export const MAP_POP_OUT_CHANNEL = "map:popOut";
export const MAP_DOCK_BACK_CHANNEL = "map:dockBack";
export const MAP_FOCUS_CHANNEL = "map:focus";
export const MAP_SET_KEEP_ON_TOP_CHANNEL = "map:setKeepOnTop";
export const MAP_STATE_CHANNEL = "map:state";
export const MAP_CHANGED_CHANNEL = "map:changed";
export const MAP_DOCKED_BACK_CHANNEL = "map:dockedBack";
export const MAP_OPEN_FILE_CHANNEL = "map:openFile";
export const MAP_OPEN_ROOM_CHANNEL = "map:openRoom";
export const MAP_SHOW_ROOM_CHANNEL = "map:showRoom";

export interface MapWindowState {
	/** Project currently shown in the popped-out Map window; null when closed. */
	projectId: string | null;
	keepOnTop: boolean;
}

export const NO_MAP_WINDOW: MapWindowState = { projectId: null, keepOnTop: false };

export interface MapOpenFileRequest {
	projectId: string;
	checkout?: string;
	filePath: string;
	line?: number;
}

export interface MapOpenRoomRequest {
	projectId: string;
	jobId?: string;
}

export interface AoMapBridge {
	popOut(projectId: string): Promise<void>;
	dockBack(): Promise<void>;
	focus(): Promise<void>;
	setKeepOnTop(on: boolean): Promise<void>;
	state(): Promise<MapWindowState>;
	onChange(listener: (state: MapWindowState) => void): () => void;
	onDockedBack(listener: (projectId: string) => void): () => void;
	openFile(request: MapOpenFileRequest): Promise<void>;
	openRoom(request: MapOpenRoomRequest): Promise<void>;
	onShowRoom(listener: (request: MapOpenRoomRequest) => void): () => void;
}

export const MAP_WINDOW_PAGE = "map.html";

export function mapWindowHash(projectId: string): string {
	return `#/map/${encodeURIComponent(projectId)}`;
}

export function mapProjectFromHash(hash: string): string | undefined {
	const match = /^#\/map\/([^/?]+)/.exec(hash);
	if (!match) return undefined;
	try {
		return decodeURIComponent(match[1]);
	} catch {
		return undefined;
	}
}

export function mapHashQuery(hash: string): URLSearchParams {
	const idx = hash.indexOf("?");
	return new URLSearchParams(idx >= 0 ? hash.slice(idx + 1) : "");
}
