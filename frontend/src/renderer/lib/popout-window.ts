// Fork addition (Crew/Plans). Shared renderer helpers for popped-out windows:
// reactive state subscription and synchronized look/locale/daemon-status bootstrap.

import { useSyncExternalStore } from "react";
import { refreshDaemonStatus } from "./daemon-status";
import { applyNewDesktopUi } from "./new-desktop-ui";
import { applyForkThemeScope } from "./shell/bridge-theme";
import { applyWindowMaterial, readStoredWindowMaterial } from "./shell/window-material";
import { applyDocumentTheme, applyDocumentThemeStyle, readStoredThemePreference, readStoredThemeStyle, resolveTheme } from "./theme";
import { useLocaleStore } from "../stores/locale-store";

export interface PopOutStateBridge<TState> {
	state(): Promise<TState>;
	onChange(listener: (next: TState) => void): () => void;
}

/**
 * Creates a shared useSyncExternalStore hook backed by a main-process pop-out bridge.
 * Subscribes only while mounted, fetches initial state once, and resets on last unmount.
 */
export function createPopOutWindowHook<TState>(
	getBridge: () => PopOutStateBridge<TState> | undefined,
	emptyState: TState,
): () => TState {
	let current: TState = emptyState;
	const listeners = new Set<() => void>();
	let stopListening: (() => void) | undefined;

	function publish(next: TState) {
		current = next;
		for (const listener of listeners) listener();
	}

	function subscribe(listener: () => void): () => void {
		listeners.add(listener);
		const bridge = getBridge();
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
			current = emptyState;
		};
	}

	const read = () => current;
	const readNone = () => emptyState;

	return function usePopOutWindow(): TState {
		return useSyncExternalStore(subscribe, read, readNone);
	};
}

/**
 * Bootstraps theme, palette, interface style, locale, and daemon-status polling
 * for a standalone popped-out renderer window. Pauses polling while hidden.
 */
export function bootstrapPopOutWindow(pollMs = 5_000): void {
	const applyLook = () => {
		applyForkThemeScope();
		applyDocumentTheme(resolveTheme(readStoredThemePreference()));
		applyDocumentThemeStyle(readStoredThemeStyle());
		applyWindowMaterial(readStoredWindowMaterial());
		applyNewDesktopUi();
	};
	applyLook();
	window.addEventListener("storage", applyLook);
	window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyLook);
	void useLocaleStore.getState().load();
	void refreshDaemonStatus().catch(() => undefined);

	window.setInterval(() => {
		if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
		void refreshDaemonStatus().catch(() => undefined);
	}, pollMs);
	if (typeof document !== "undefined") {
		document.addEventListener("visibilitychange", () => {
			if (document.visibilityState === "visible") {
				void refreshDaemonStatus().catch(() => undefined);
			}
		});
	}
}
