import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
	isWindowMaterial,
	windowsBackgroundMaterialFor,
	type WindowMaterial,
	type WindowsBackgroundMaterial,
} from "../shared/window-material";
import { readWindowTranslucencyPreference, writeWindowTranslucencyPreference } from "./window-state";

const WINDOW_MATERIAL_FILENAME = "window-material.json";

export interface MaterialAwareWindow {
	isDestroyed(): boolean;
	setBackgroundColor(color: string): void;
	setVibrancy?: (type: "under-window" | null) => void;
	setBackgroundMaterial?: (material: WindowsBackgroundMaterial) => void;
}

export function readWindowMaterialPreference(dir: string, platform: NodeJS.Platform = process.platform): WindowMaterial {
	if (platform !== "darwin" && platform !== "win32") return "solid";
	try {
		const raw = readFileSync(path.join(dir, WINDOW_MATERIAL_FILENAME), "utf8");
		const parsed = JSON.parse(raw) as { material?: unknown } | null;
		if (parsed && typeof parsed === "object" && isWindowMaterial(parsed.material)) {
			return parsed.material;
		}
	} catch {
		// Fall through to legacy translucency preference or platform default.
	}
	if (platform === "darwin") {
		return readWindowTranslucencyPreference(dir) ? "subtle" : "solid";
	}
	return "solid";
}

export function writeWindowMaterialPreference(dir: string, material: WindowMaterial): boolean {
	let saved = false;
	try {
		mkdirSync(dir, { recursive: true });
		const target = path.join(dir, WINDOW_MATERIAL_FILENAME);
		const tmp = `${target}.${process.pid}.tmp`;
		writeFileSync(tmp, JSON.stringify({ material }), "utf8");
		renameSync(tmp, target);
		saved = true;
	} catch (error) {
		console.warn("AO: failed to persist window material preference:", error);
	}
	writeWindowTranslucencyPreference(dir, material !== "solid");
	return saved;
}

export function popOutWindowMaterialOptions(
	platform: NodeJS.Platform,
	material: WindowMaterial,
	opaqueBackgroundColor: string,
): Record<string, unknown> {
	if (material === "solid") {
		return { backgroundColor: opaqueBackgroundColor };
	}
	if (platform === "darwin") {
		return {
			transparent: true,
			vibrancy: "under-window" as const,
			visualEffectState: "followWindow" as const,
			backgroundColor: "#00000000",
		};
	}
	if (platform === "win32") {
		return {
			backgroundMaterial: windowsBackgroundMaterialFor(material),
			backgroundColor: "#00000000",
		};
	}
	return { backgroundColor: opaqueBackgroundColor };
}

export function applyNativeWindowMaterial(
	win: MaterialAwareWindow,
	options: {
		platform: NodeJS.Platform;
		transparent: boolean;
		material: WindowMaterial;
		opaqueBackgroundColor: string;
	},
): { applied: boolean; requiresRestart: boolean } {
	if (win.isDestroyed()) return { applied: false, requiresRestart: false };
	const { platform, transparent, material, opaqueBackgroundColor } = options;

	if (platform === "darwin") {
		const wantTranslucent = material !== "solid";
		if (wantTranslucent && !transparent) {
			win.setBackgroundColor(opaqueBackgroundColor);
			return { applied: false, requiresRestart: true };
		}
		if (transparent) {
			win.setVibrancy?.(wantTranslucent ? "under-window" : null);
		}
		win.setBackgroundColor(wantTranslucent ? "#00000000" : opaqueBackgroundColor);
		return { applied: true, requiresRestart: false };
	}

	if (platform === "win32") {
		const nativeMaterial = windowsBackgroundMaterialFor(material);
		try {
			win.setBackgroundMaterial?.(nativeMaterial);
		} catch {
			// Older Windows versions reject setBackgroundMaterial; fall back to opaque color.
			win.setBackgroundColor(opaqueBackgroundColor);
			return { applied: material === "solid", requiresRestart: false };
		}
		win.setBackgroundColor(material === "solid" ? opaqueBackgroundColor : "#00000000");
		return { applied: true, requiresRestart: false };
	}

	win.setBackgroundColor(opaqueBackgroundColor);
	return { applied: true, requiresRestart: false };
}
