// Fork addition (Crew). The Studio window as the renderer sees it: whether one
// is open, for which project, and whether it stays on top. Only the desktop app
// has the bridge; the browser preview has no second window.
import { useSyncExternalStore } from "react";
import { NO_STUDIO_WINDOW, type AoStudioBridge, type StudioWindowState } from "../../../shared/studio-window";

declare global {
	interface Window {
		/** The desktop app's Studio window bridge (preload/studio-bridge.ts). */
		aoStudio?: AoStudioBridge;
	}
}

export function studioBridge(): AoStudioBridge | undefined {
	return typeof window === "undefined" ? undefined : window.aoStudio;
}

let current: StudioWindowState = NO_STUDIO_WINDOW;
const listeners = new Set<() => void>();
let stopListening: (() => void) | undefined;

function publish(next: StudioWindowState) {
	current = next;
	for (const listener of listeners) listener();
}

/** Listens to main while anything reads the state; the first reader also asks for it, unless a change got there first. */
function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	const bridge = studioBridge();
	if (bridge && !stopListening) {
		let changed = false;
		stopListening = bridge.onChange((next) => {
			changed = true;
			publish(next);
		});
		void bridge.state().then((next) => {
			if (!changed) publish(next);
		}, () => undefined);
	}
	return () => {
		listeners.delete(listener);
		if (listeners.size > 0) return;
		stopListening?.();
		stopListening = undefined;
		current = NO_STUDIO_WINDOW;
	};
}

const read = () => current;
const readNone = () => NO_STUDIO_WINDOW;

export function useStudioWindow(): StudioWindowState {
	return useSyncExternalStore(subscribe, read, readNone);
}
