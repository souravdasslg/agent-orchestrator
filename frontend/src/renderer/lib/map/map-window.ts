// Fork addition (Map). The Map window as the renderer sees it.
import { useSyncExternalStore } from "react";
import { NO_MAP_WINDOW, type AoMapBridge, type MapWindowState } from "../../../shared/map-window";

declare global {
	interface Window {
		aoMap?: AoMapBridge;
	}
}

export function mapBridge(): AoMapBridge | undefined {
	return typeof window === "undefined" ? undefined : window.aoMap;
}

let current: MapWindowState = NO_MAP_WINDOW;
const listeners = new Set<() => void>();
let stopListening: (() => void) | undefined;

function publish(next: MapWindowState) {
	current = next;
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	const bridge = mapBridge();
	if (bridge && !stopListening) {
		let changed = false;
		stopListening = bridge.onChange((next) => {
			changed = true;
			publish(next);
		});
		void bridge.state().then(
			(next) => {
				if (!changed) publish(next);
			},
			() => undefined,
		);
	}
	return () => {
		listeners.delete(listener);
		if (listeners.size > 0) return;
		stopListening?.();
		stopListening = undefined;
		current = NO_MAP_WINDOW;
	};
}

const read = () => current;
const readNone = () => NO_MAP_WINDOW;

export function useMapWindow(): MapWindowState {
	return useSyncExternalStore(subscribe, read, readNone);
}
