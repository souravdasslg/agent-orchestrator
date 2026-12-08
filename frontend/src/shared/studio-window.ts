// Fork addition (Crew). The Studio window's contract between the main
// process, the preload bridge and the renderer: one Studio window at most,
// showing one project's floor, popped out of the main window and docked back.

export const STUDIO_POP_OUT_CHANNEL = "studio:popOut";
export const STUDIO_DOCK_BACK_CHANNEL = "studio:dockBack";
export const STUDIO_FOCUS_CHANNEL = "studio:focus";
export const STUDIO_SET_KEEP_ON_TOP_CHANNEL = "studio:setKeepOnTop";
export const STUDIO_STATE_CHANNEL = "studio:state";
/** Main to every app window: the Studio window opened, closed, moved to another project or changed Keep on top. */
export const STUDIO_CHANGED_CHANNEL = "studio:changed";
/** Main to the main window: the Studio window docked back; show this project's Studio there. */
export const STUDIO_DOCKED_BACK_CHANNEL = "studio:dockedBack";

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
}

/** The hash route the Studio window loads, for the renderer's root route studio.$projectId. */
export function studioWindowHash(projectId: string): string {
	return `#/studio/${encodeURIComponent(projectId)}`;
}
