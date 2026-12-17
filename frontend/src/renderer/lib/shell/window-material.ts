import { useSyncExternalStore } from "react";
import { isWindowMaterial, type WindowMaterial } from "../../../shared/window-material";
import { aoBridge } from "../bridge";
import * as platform from "../platform";
import { windowTranslucencyStorageKey } from "../window-translucency";
import { shellEnabled } from "./shell-flag";

export type { WindowMaterial };

export const windowMaterialStorageKey = "ao.material";
const compatWindowMaterialStorageKey = "ao.windowMaterial";

let materialRestartRequired = false;
let applySeq = 0;
const restartListeners = new Set<() => void>();

function setMaterialRestartRequired(next: boolean): void {
	if (materialRestartRequired === next) return;
	materialRestartRequired = next;
	for (const listener of restartListeners) listener();
}

function subscribeMaterialRestartRequired(listener: () => void): () => void {
	restartListeners.add(listener);
	return () => {
		restartListeners.delete(listener);
	};
}

export function useWindowMaterialRestartRequired(): boolean {
	return useSyncExternalStore(
		subscribeMaterialRestartRequired,
		() => materialRestartRequired,
		() => false,
	);
}

function isMac(): boolean {
	return "isMacPlatform" in platform && typeof platform.isMacPlatform === "function" ? platform.isMacPlatform() : false;
}

function isWindows(): boolean {
	return "isWindowsPlatform" in platform && typeof platform.isWindowsPlatform === "function" ? platform.isWindowsPlatform() : false;
}

export function windowMaterialSupported(): boolean {
	return isMac() || isWindows();
}

export function defaultWindowMaterial(): WindowMaterial {
	if (isMac()) return "subtle";
	return "solid";
}

function getStorage(): Storage | null {
	try {
		return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
	} catch {
		return null;
	}
}

export function readStoredWindowMaterial(): WindowMaterial {
	if (!windowMaterialSupported()) return "solid";
	const storage = getStorage();
	if (!storage) return defaultWindowMaterial();
	const primary = storage.getItem(windowMaterialStorageKey);
	if (isWindowMaterial(primary)) return primary;
	const compat = storage.getItem(compatWindowMaterialStorageKey);
	if (isWindowMaterial(compat)) return compat;
	const legacy = storage.getItem(windowTranslucencyStorageKey);
	if (legacy === "false") return "solid";
	if (legacy === "true") return "subtle";
	return defaultWindowMaterial();
}

export function writeStoredWindowMaterial(material: WindowMaterial): void {
	const storage = getStorage();
	if (!storage) return;
	try {
		storage.setItem(windowMaterialStorageKey, material);
		storage.setItem(compatWindowMaterialStorageKey, material);
		storage.setItem(windowTranslucencyStorageKey, String(material !== "solid"));
	} catch {
		// Ignore quota or unavailable storage.
	}
}

export function applyWindowMaterial(material: WindowMaterial, enabled = shellEnabled()): void {
	if (typeof document === "undefined") return;
	const root = document.documentElement;
	if (!enabled) {
		delete root.dataset.bhqMaterial;
		delete root.dataset.windowMaterial;
		return;
	}
	const effective: WindowMaterial = windowMaterialSupported() ? material : "solid";
	const seq = ++applySeq;
	root.dataset.bhqMaterial = effective;
	root.dataset.windowMaterial = effective;

	const translucent = effective !== "solid";
	if (translucent) {
		if (!materialRestartRequired) {
			root.dataset.windowTranslucent = "true";
		}
	} else {
		delete root.dataset.windowTranslucent;
		setMaterialRestartRequired(false);
	}

	const bridgeCall = aoBridge.theme?.setWindowMaterial
		? aoBridge.theme.setWindowMaterial(effective)
		: aoBridge.theme?.setWindowTranslucent?.(translucent);

	void bridgeCall
		?.then((result) => {
			if (seq !== applySeq) return;
			const requiresRestart = Boolean(translucent && result && result.requiresRestart);
			setMaterialRestartRequired(requiresRestart);
			if (translucent && result && !result.applied) {
				delete root.dataset.windowTranslucent;
			}
		})
		.catch(() => undefined);
}
