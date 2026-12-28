// Fork addition (Crew). The Studio window's contract between the main
// process, the preload bridge and the renderer: one Studio window at most,
// showing one project's Studio, popped out of the main window and docked back.

export const STUDIO_POP_OUT_CHANNEL = "studio:popOut";
export const STUDIO_DOCK_BACK_CHANNEL = "studio:dockBack";
export const STUDIO_FOCUS_CHANNEL = "studio:focus";
export const STUDIO_SET_KEEP_ON_TOP_CHANNEL = "studio:setKeepOnTop";
export const STUDIO_STATE_CHANNEL = "studio:state";
/** Main to every app window: the Studio window opened, closed, moved to another project or changed Keep on top. */
export const STUDIO_CHANGED_CHANNEL = "studio:changed";
/** Main to the main window: the Studio window docked back; show this project's Studio there. */
export const STUDIO_DOCKED_BACK_CHANNEL = "studio:dockedBack";
/** The Studio window asks main to open a crew room in the main window. */
export const STUDIO_OPEN_ROOM_CHANNEL = "studio:openRoom";
/** Main to the main window: open this crew room (and bring the main window forward). */
export const STUDIO_SHOW_ROOM_CHANNEL = "studio:showRoom";
/** The Studio window asks main to open a member session (or its Browser tab) in the main window. */
export const STUDIO_OPEN_SESSION_CHANNEL = "studio:openSession";
/** Main to the main window: open this session (and bring the main window forward). */
export const STUDIO_SHOW_SESSION_CHANNEL = "studio:showSession";

/** What the Studio window asks the main window to open: a job's crew room, the project's newest room, or the start screen with Crew on. */
export interface StudioRoomRequest {
	projectId: string;
	jobId?: string;
	/** The start screen with Crew on, in place of a room. */
	start?: boolean;
}

/** What the Studio window asks the main window to open for a member's session. */
export interface StudioSessionRequest {
	projectId: string;
	sessionId: string;
	tab?: "chat" | "browser";
}

export interface StudioWindowState {
	/** The project the Studio window shows; null while there is no Studio window. */
	projectId: string | null;
	keepOnTop: boolean;
}

export const NO_STUDIO_WINDOW: StudioWindowState = { projectId: null, keepOnTop: false };

/** What the preload exposes as window.aoStudio, in the main window and the Studio window alike. */
export interface AoStudioBridge {
	/** Opens the Studio window on this project, or moves it there and brings it forward. */
	popOut(projectId: string): Promise<void>;
	/** Closes the Studio window; the main window then shows that project's Studio. */
	dockBack(): Promise<void>;
	/** Brings the Studio window forward. */
	focus(): Promise<void>;
	setKeepOnTop(on: boolean): Promise<void>;
	state(): Promise<StudioWindowState>;
	onChange(listener: (state: StudioWindowState) => void): () => void;
	onDockedBack(listener: (projectId: string) => void): () => void;
	/** From the Studio window: opens the crew room in the main window and brings it forward. */
	openRoom(request: StudioRoomRequest): Promise<void>;
	/** In the main window: the Studio window asked for this crew room. */
	onShowRoom(listener: (request: StudioRoomRequest) => void): () => void;
	/** From the Studio window: opens a session (or its Browser tab) in the main window and brings it forward. */
	openSession(request: StudioSessionRequest): Promise<void>;
	/** In the main window: the Studio window asked to open this session. */
	onShowSession(listener: (request: StudioSessionRequest) => void): () => void;
}

/** The hash the Studio window's page reads its project from. */
export function studioWindowHash(projectId: string): string {
	return `#/studio/${encodeURIComponent(projectId)}`;
}

/** The Studio window's page, beside the app's own page in the renderer. */
export const STUDIO_WINDOW_PAGE = "studio.html";

/** The project a Studio window's hash names; undefined for any other hash. */
export function studioProjectFromHash(hash: string): string | undefined {
	const match = /^#\/studio\/([^/]+)$/.exec(hash);
	if (!match) return undefined;
	try {
		return decodeURIComponent(match[1]);
	} catch {
		return undefined;
	}
}
