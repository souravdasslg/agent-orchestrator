import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../components/ui/tooltip";
import { aoBridge } from "../lib/bridge";
import { useUiStore } from "../stores/ui-store";

const envState = vi.hoisted(() => ({
	shell: true,
	mac: true,
	windows: false,
}));

vi.mock("../lib/shell/shell-flag", () => ({
	shellEnabled: () => envState.shell,
}));

vi.mock("../lib/platform", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../lib/platform")>();
	return {
		...actual,
		isMacPlatform: () => envState.mac,
		isWindowsPlatform: () => envState.windows,
	};
});

import { WindowMaterialRow } from "../components/fork/WindowMaterialRow";
import {
	applyWindowMaterial,
	defaultWindowMaterial,
	readStoredWindowMaterial,
	windowMaterialStorageKey,
	windowMaterialSupported,
	writeStoredWindowMaterial,
} from "../lib/shell/window-material";

beforeEach(() => {
	envState.shell = true;
	envState.mac = true;
	envState.windows = false;
	window.localStorage.clear();
	delete document.documentElement.dataset.bhqMaterial;
	delete document.documentElement.dataset.windowMaterial;
	delete document.documentElement.dataset.windowTranslucent;
	useUiStore.setState({ windowMaterial: "subtle", windowTranslucency: true });
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	delete document.documentElement.dataset.bhqMaterial;
	delete document.documentElement.dataset.windowMaterial;
	delete document.documentElement.dataset.windowTranslucent;
});

describe("window material setting", () => {
	it("defaults to subtle on macOS, solid opt-in on Windows, and unsupported solid on Linux", () => {
		expect(windowMaterialSupported()).toBe(true);
		expect(defaultWindowMaterial()).toBe("subtle");
		expect(readStoredWindowMaterial()).toBe("subtle");

		envState.mac = false;
		envState.windows = true;
		expect(windowMaterialSupported()).toBe(true);
		expect(defaultWindowMaterial()).toBe("solid");
		expect(readStoredWindowMaterial()).toBe("solid");

		envState.windows = false;
		expect(windowMaterialSupported()).toBe(false);
		expect(readStoredWindowMaterial()).toBe("solid");
	});

	it("persists ao.material and keeps compat and translucency keys in sync", () => {
		writeStoredWindowMaterial("glass");
		expect(window.localStorage.getItem(windowMaterialStorageKey)).toBe("glass");
		expect(window.localStorage.getItem("ao.windowMaterial")).toBe("glass");
		expect(window.localStorage.getItem("ao.windowTranslucency")).toBe("true");
		expect(readStoredWindowMaterial()).toBe("glass");

		writeStoredWindowMaterial("solid");
		expect(window.localStorage.getItem(windowMaterialStorageKey)).toBe("solid");
		expect(window.localStorage.getItem("ao.windowTranslucency")).toBe("false");
		expect(readStoredWindowMaterial()).toBe("solid");
	});

	it("reads legacy ao.windowMaterial and ao.windowTranslucency when ao.material is absent", () => {
		window.localStorage.setItem("ao.windowMaterial", "glass");
		expect(readStoredWindowMaterial()).toBe("glass");

		window.localStorage.clear();
		window.localStorage.setItem("ao.windowTranslucency", "false");
		expect(readStoredWindowMaterial()).toBe("solid");

		window.localStorage.setItem("ao.windowTranslucency", "true");
		expect(readStoredWindowMaterial()).toBe("subtle");
	});

	it("applies data-bhq-material and data-window-translucent live and handles restart-required", async () => {
		const spy = vi.spyOn(aoBridge.theme, "setWindowMaterial").mockResolvedValue({
			applied: true,
			requiresRestart: false,
		});

		applyWindowMaterial("glass");
		expect(document.documentElement.dataset.bhqMaterial).toBe("glass");
		expect(document.documentElement.dataset.windowMaterial).toBe("glass");
		expect(document.documentElement.dataset.windowTranslucent).toBe("true");
		expect(spy).toHaveBeenCalledWith("glass");

		applyWindowMaterial("solid");
		expect(document.documentElement.dataset.bhqMaterial).toBe("solid");
		expect(document.documentElement.dataset.windowTranslucent).toBeUndefined();
		expect(spy).toHaveBeenLastCalledWith("solid");

		spy.mockResolvedValueOnce({ applied: false, requiresRestart: true });
		applyWindowMaterial("subtle");
		await Promise.resolve();
		await Promise.resolve();
		expect(document.documentElement.dataset.bhqMaterial).toBe("subtle");
		expect(document.documentElement.dataset.windowTranslucent).toBeUndefined();

		applyWindowMaterial("solid");
		expect(document.documentElement.dataset.windowTranslucent).toBeUndefined();
	});

	it("clears material data attributes when shell is off", () => {
		document.documentElement.dataset.bhqMaterial = "glass";
		document.documentElement.dataset.windowMaterial = "glass";
		applyWindowMaterial("glass", false);
		expect(document.documentElement.dataset.bhqMaterial).toBeUndefined();
		expect(document.documentElement.dataset.windowMaterial).toBeUndefined();
	});

	it("switches live through WindowMaterialRow radio cards and shows the terminal note", async () => {
		vi.spyOn(aoBridge.theme, "setWindowMaterial").mockResolvedValue({
			applied: true,
			requiresRestart: false,
		});
		const queryClient = new QueryClient();
		render(
			<QueryClientProvider client={queryClient}>
				<TooltipProvider>
					<WindowMaterialRow />
				</TooltipProvider>
			</QueryClientProvider>,
		);

		expect(screen.getByText("Never see-through behind a running terminal.")).toBeInTheDocument();
		const glassRadio = screen.getByRole("radio", { name: /Glass/i });
		expect(glassRadio).toHaveAttribute("aria-checked", "false");

		await userEvent.click(glassRadio);
		expect(glassRadio).toHaveAttribute("aria-checked", "true");
		expect(useUiStore.getState().windowMaterial).toBe("glass");
		expect(document.documentElement.dataset.bhqMaterial).toBe("glass");
		expect(window.localStorage.getItem(windowMaterialStorageKey)).toBe("glass");

		const solidRadio = screen.getByRole("radio", { name: /Solid/i });
		await userEvent.click(solidRadio);
		expect(solidRadio).toHaveAttribute("aria-checked", "true");
		expect(useUiStore.getState().windowMaterial).toBe("solid");
		expect(document.documentElement.dataset.windowTranslucent).toBeUndefined();
	});
});
