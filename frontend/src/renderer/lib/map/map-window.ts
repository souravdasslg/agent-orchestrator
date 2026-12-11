// Fork addition (Map). The Map window as the renderer sees it, using the shared pop-out hook.
import { NO_MAP_WINDOW, type AoMapBridge, type MapWindowState } from "../../../shared/map-window";
import { createPopOutWindowHook } from "../popout-window";

declare global {
	interface Window {
		aoMap?: AoMapBridge;
	}
}

export function mapBridge(): AoMapBridge | undefined {
	return typeof window === "undefined" ? undefined : window.aoMap;
}

export const useMapWindow: () => MapWindowState = createPopOutWindowHook(mapBridge, NO_MAP_WINDOW);
