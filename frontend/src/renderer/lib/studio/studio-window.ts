// Fork addition (Crew). The Studio window as the renderer sees it: whether one
// is open, for which project, and whether it stays on top. Only the desktop app
// has the bridge; the browser preview has no second window.
import { NO_STUDIO_WINDOW, type AoStudioBridge, type StudioWindowState } from "../../../shared/studio-window";
import { createPopOutWindowHook } from "../popout-window";

declare global {
	interface Window {
		/** The desktop app's Studio window bridge (preload/studio-bridge.ts). */
		aoStudio?: AoStudioBridge;
	}
}

export function studioBridge(): AoStudioBridge | undefined {
	return typeof window === "undefined" ? undefined : window.aoStudio;
}

export const useStudioWindow: () => StudioWindowState = createPopOutWindowHook(studioBridge, NO_STUDIO_WINDOW);
