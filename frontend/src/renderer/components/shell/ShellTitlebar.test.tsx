// Fork addition (Shell). Unit tests for ShellTitlebar history navigation across
// sidebar states and platforms.

import { act, fireEvent, render as rtlRender, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "../../stores/ui-store";
import { TooltipProvider } from "../ui/tooltip";

function render(ui: ReactElement) {
	return rtlRender(<TooltipProvider>{ui}</TooltipProvider>);
}

const { history, mockCanGoBack, mockIsMac, mockIsLinux, emitHistory } = vi.hoisted(() => {
	let listener: ((args: { location: { state: { __TSR_index: number } }; action: { type: string } }) => void) | null = null;
	const history = {
		back: vi.fn(),
		forward: vi.fn(),
		location: { state: { __TSR_index: 0 } },
		subscribe: vi.fn((cb: (args: { location: { state: { __TSR_index: number } }; action: { type: string } }) => void) => {
			listener = cb;
			return () => {
				if (listener === cb) listener = null;
			};
		}),
	};
	return {
		history,
		mockCanGoBack: vi.fn(() => false),
		mockIsMac: vi.fn(() => true),
		mockIsLinux: vi.fn(() => false),
		emitHistory: (index: number, type = "BACK") => {
			history.location.state.__TSR_index = index;
			listener?.({ location: { state: { __TSR_index: index } }, action: { type } });
		},
	};
});

vi.mock("@tanstack/react-router", () => ({
	useCanGoBack: () => mockCanGoBack(),
	useRouter: () => ({ history, navigate: vi.fn() }),
}));

vi.mock("../../lib/platform", () => ({
	isLinuxPlatform: () => mockIsLinux(),
	isMacPlatform: () => mockIsMac(),
}));

const { ShellTitlebar } = await import("./ShellTitlebar");

describe("ShellTitlebar", () => {
	beforeEach(() => {
		history.back.mockReset();
		history.forward.mockReset();
		history.location.state.__TSR_index = 0;
		mockCanGoBack.mockReturnValue(false);
		mockIsMac.mockReturnValue(true);
		mockIsLinux.mockReturnValue(false);
		delete document.documentElement.dataset.aoPlatform;
		useUiStore.setState({ isSidebarOpen: true });
	});

	afterEach(() => {
		delete document.documentElement.dataset.aoPlatform;
		useUiStore.setState({ isSidebarOpen: true });
	});

	it.each([
		{ label: "macOS preview", mac: true, linux: false, darwin: false, sidebarOpen: true },
		{ label: "macOS preview", mac: true, linux: false, darwin: false, sidebarOpen: false },
		{ label: "macOS desktop", mac: true, linux: false, darwin: true, sidebarOpen: true },
		{ label: "macOS desktop", mac: true, linux: false, darwin: true, sidebarOpen: false },
		{ label: "Linux", mac: false, linux: true, darwin: false, sidebarOpen: true },
		{ label: "Linux", mac: false, linux: true, darwin: false, sidebarOpen: false },
	])(
		"renders active Back and Forward arrows on $label with sidebar open=$sidebarOpen",
		({ mac, linux, darwin, sidebarOpen }) => {
			mockIsMac.mockReturnValue(mac);
			mockIsLinux.mockReturnValue(linux);
			if (darwin) document.documentElement.dataset.aoPlatform = "darwin";
			useUiStore.setState({ isSidebarOpen: sidebarOpen });
			mockCanGoBack.mockReturnValue(true);

			const { container } = render(<ShellTitlebar />);
			act(() => {
				emitHistory(2, "PUSH");
				emitHistory(1, "BACK");
			});

			const historySlot = container.querySelector<HTMLElement>('[data-slot="titlebar-history"]');
			expect(historySlot).not.toBeNull();
			expect(historySlot?.hasAttribute("aria-hidden")).toBe(false);
			expect(historySlot?.hasAttribute("inert")).toBe(false);

			const back = screen.getByRole("button", { name: "Go back" });
			const forward = screen.getByRole("button", { name: "Go forward" });
			expect(back).toBeEnabled();
			expect(forward).toBeEnabled();

			fireEvent.click(back);
			fireEvent.click(forward);
			expect(history.back).toHaveBeenCalledOnce();
			expect(history.forward).toHaveBeenCalledOnce();
		},
	);

	it("keeps arrows disabled when no history exists and enables Back when onBack is provided", () => {
		const onBack = vi.fn();
		const { rerender } = render(<ShellTitlebar />);
		expect(screen.getByRole("button", { name: "Go back" })).toBeDisabled();
		expect(screen.getByRole("button", { name: "Go forward" })).toBeDisabled();

		rerender(
			<TooltipProvider>
				<ShellTitlebar onBack={onBack} />
			</TooltipProvider>,
		);
		const back = screen.getByRole("button", { name: "Go back" });
		expect(back).toBeEnabled();
		fireEvent.click(back);
		expect(onBack).toHaveBeenCalledOnce();
		expect(history.back).not.toHaveBeenCalled();
	});

	it("keeps Back and Forward active on Home when router history exists even if historyLocked is passed", () => {
		mockCanGoBack.mockReturnValue(true);
		render(<ShellTitlebar historyLocked />);
		act(() => {
			emitHistory(1, "PUSH");
			emitHistory(0, "BACK");
		});

		expect(screen.getByRole("button", { name: "Go back" })).toBeEnabled();
		expect(screen.getByRole("button", { name: "Go forward" })).toBeEnabled();
	});
});
