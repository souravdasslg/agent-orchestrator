// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	applyNativeWindowMaterial,
	popOutWindowMaterialOptions,
	readWindowMaterialPreference,
	writeWindowMaterialPreference,
	type MaterialAwareWindow,
} from "./window-material";
import { readWindowTranslucencyPreference } from "./window-state";

const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(path.join(process.cwd(), ".window-material-test-"));
	tempDirs.push(dir);
	return dir;
}

function fakeWindow() {
	return {
		isDestroyed: () => false,
		setBackgroundColor: vi.fn<(color: string) => void>(),
		setVibrancy: vi.fn<(type: "under-window" | null) => void>(),
		setBackgroundMaterial: vi.fn<(material: "none" | "mica" | "acrylic") => void>(),
	} satisfies MaterialAwareWindow;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("main-process window material helpers", () => {
	it("persists window material and syncs legacy window-translucency preference", () => {
		const dir = makeTempDir();
		expect(readWindowMaterialPreference(dir, "darwin")).toBe("subtle");
		expect(readWindowMaterialPreference(dir, "win32")).toBe("solid");
		expect(readWindowMaterialPreference(dir, "linux")).toBe("solid");

		expect(writeWindowMaterialPreference(dir, "glass")).toBe(true);
		expect(readWindowMaterialPreference(dir, "darwin")).toBe("glass");
		expect(readWindowMaterialPreference(dir, "win32")).toBe("glass");
		expect(readWindowMaterialPreference(dir, "linux")).toBe("solid");
		expect(readWindowTranslucencyPreference(dir)).toBe(true);

		expect(writeWindowMaterialPreference(dir, "solid")).toBe(true);
		expect(readWindowMaterialPreference(dir, "darwin")).toBe("solid");
		expect(readWindowTranslucencyPreference(dir)).toBe(false);
	});

	it("builds transparent vibrancy options for macOS pop-outs and backgroundMaterial for Windows pop-outs", () => {
		expect(popOutWindowMaterialOptions("darwin", "glass", "#04070c")).toEqual({
			transparent: true,
			vibrancy: "under-window",
			visualEffectState: "followWindow",
			backgroundColor: "#00000000",
		});
		expect(popOutWindowMaterialOptions("darwin", "solid", "#04070c")).toEqual({
			backgroundColor: "#04070c",
		});
		expect(popOutWindowMaterialOptions("win32", "subtle", "#04070c")).toEqual({
			backgroundMaterial: "mica",
			backgroundColor: "#00000000",
		});
		expect(popOutWindowMaterialOptions("win32", "glass", "#04070c")).toEqual({
			backgroundMaterial: "acrylic",
			backgroundColor: "#00000000",
		});
		expect(popOutWindowMaterialOptions("linux", "glass", "#04070c")).toEqual({
			backgroundColor: "#04070c",
		});
	});

	it("switches macOS vibrancy live when created transparent, and requires restart when created opaque", () => {
		const transparentWin = fakeWindow();
		expect(
			applyNativeWindowMaterial(transparentWin, {
				platform: "darwin",
				transparent: true,
				material: "glass",
				opaqueBackgroundColor: "#04070c",
			}),
		).toEqual({ applied: true, requiresRestart: false });
		expect(transparentWin.setVibrancy).toHaveBeenCalledWith("under-window");
		expect(transparentWin.setBackgroundColor).toHaveBeenCalledWith("#00000000");

		expect(
			applyNativeWindowMaterial(transparentWin, {
				platform: "darwin",
				transparent: true,
				material: "solid",
				opaqueBackgroundColor: "#04070c",
			}),
		).toEqual({ applied: true, requiresRestart: false });
		expect(transparentWin.setVibrancy).toHaveBeenLastCalledWith(null);
		expect(transparentWin.setBackgroundColor).toHaveBeenLastCalledWith("#04070c");

		const opaqueWin = fakeWindow();
		expect(
			applyNativeWindowMaterial(opaqueWin, {
				platform: "darwin",
				transparent: false,
				material: "glass",
				opaqueBackgroundColor: "#04070c",
			}),
		).toEqual({ applied: false, requiresRestart: true });
		expect(opaqueWin.setVibrancy).not.toHaveBeenCalled();
	});

	it("applies Windows 11 mica/acrylic/none live and falls back cleanly when unsupported", () => {
		const win = fakeWindow();
		expect(
			applyNativeWindowMaterial(win, {
				platform: "win32",
				transparent: false,
				material: "subtle",
				opaqueBackgroundColor: "#04070c",
			}),
		).toEqual({ applied: true, requiresRestart: false });
		expect(win.setBackgroundMaterial).toHaveBeenCalledWith("mica");
		expect(win.setBackgroundColor).toHaveBeenCalledWith("#00000000");

		applyNativeWindowMaterial(win, {
			platform: "win32",
			transparent: false,
			material: "glass",
			opaqueBackgroundColor: "#04070c",
		});
		expect(win.setBackgroundMaterial).toHaveBeenLastCalledWith("acrylic");

		applyNativeWindowMaterial(win, {
			platform: "win32",
			transparent: false,
			material: "solid",
			opaqueBackgroundColor: "#04070c",
		});
		expect(win.setBackgroundMaterial).toHaveBeenLastCalledWith("none");
		expect(win.setBackgroundColor).toHaveBeenLastCalledWith("#04070c");

		win.setBackgroundMaterial.mockImplementationOnce(() => {
			throw new Error("unsupported OS version");
		});
		expect(
			applyNativeWindowMaterial(win, {
				platform: "win32",
				transparent: false,
				material: "glass",
				opaqueBackgroundColor: "#04070c",
			}),
		).toEqual({ applied: false, requiresRestart: false });
		expect(win.setBackgroundColor).toHaveBeenLastCalledWith("#04070c");
	});
});
