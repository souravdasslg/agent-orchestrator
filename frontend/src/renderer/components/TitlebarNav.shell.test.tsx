// Fork addition (Shell). Verifies shell titlebar header layout: logo first in
// the corner, Back and Forward always visible and active (sidebar open or
// collapsed), sidebar toggle pinned at the right end, and untouched upstream
// order when the shell is off.

import { act, fireEvent, render as rtlRender, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "../stores/ui-store";
import { TooltipProvider } from "./ui/tooltip";

function render(ui: ReactElement) {
	return rtlRender(<TooltipProvider>{ui}</TooltipProvider>);
}

const { history, mockCanGoBack, mockShellEnabled, mockIsMac, mockIsLinux, emitHistory } = vi.hoisted(() => {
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
		mockShellEnabled: vi.fn(() => true),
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
	useNavigate: () => vi.fn(),
	useRouter: () => ({ history, navigate: vi.fn() }),
}));

vi.mock("../lib/platform", () => ({
	isLinuxPlatform: () => mockIsLinux(),
	isMacPlatform: () => mockIsMac(),
}));

vi.mock("../lib/shell/shell-flag", () => ({
	shellEnabled: () => mockShellEnabled(),
}));

const { TitlebarNav } = await import("./TitlebarNav");

function tabbableButtons(container: HTMLElement): HTMLButtonElement[] {
	return Array.from(container.querySelectorAll<HTMLButtonElement>("button")).filter(
		(btn) => !btn.disabled && btn.tabIndex >= 0 && !btn.closest("[inert]"),
	);
}

describe("TitlebarNav with shell enabled", () => {
	beforeEach(() => {
		history.back.mockReset();
		history.forward.mockReset();
		history.location.state.__TSR_index = 0;
		mockCanGoBack.mockReturnValue(false);
		mockShellEnabled.mockReturnValue(true);
		mockIsMac.mockReturnValue(true);
		mockIsLinux.mockReturnValue(false);
		delete document.documentElement.dataset.aoPlatform;
		useUiStore.setState({ isSidebarOpen: true });
	});

	afterEach(() => {
		delete document.documentElement.dataset.aoPlatform;
		useUiStore.setState({ isSidebarOpen: true });
	});

	it("shows brand, always-visible history arrows, and toggle in DOM and tab order when sidebar is open", () => {
		mockCanGoBack.mockReturnValue(true);
		const { container } = render(<TitlebarNav />);
		act(() => {
			emitHistory(2, "PUSH");
			emitHistory(1, "BACK");
		});

		const nav = screen.getByRole("navigation", { name: "Window navigation" });
		const brandSlot = container.querySelector<HTMLElement>('[data-slot="titlebar-brand"]');
		const historySlot = container.querySelector<HTMLElement>('[data-slot="titlebar-history"]');
		const toggleSlot = container.querySelector<HTMLElement>('[data-slot="titlebar-toggle"]');
		const brandButton = screen.getByRole("button", { name: "Go to home" });
		const backButton = screen.getByRole("button", { name: "Go back" });
		const forwardButton = screen.getByRole("button", { name: "Go forward" });
		const toggleButton = screen.getByRole("button", { name: "Collapse sidebar" });

		expect(brandSlot).not.toBeNull();
		expect(historySlot).not.toBeNull();
		expect(toggleSlot).not.toBeNull();
		expect(nav).toHaveAttribute("data-shell-titlebar", "open");
		expect(historySlot?.hasAttribute("aria-hidden")).toBe(false);
		expect(historySlot?.hasAttribute("inert")).toBe(false);
		expect(brandSlot!.compareDocumentPosition(historySlot!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(historySlot!.compareDocumentPosition(toggleSlot!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(toggleSlot).toContainElement(toggleButton);

		expect(backButton).toBeEnabled();
		expect(forwardButton).toBeEnabled();
		fireEvent.click(backButton);
		fireEvent.click(forwardButton);
		expect(history.back).toHaveBeenCalledOnce();
		expect(history.forward).toHaveBeenCalledOnce();

		const tabbables = tabbableButtons(nav);
		expect(tabbables).toEqual([brandButton, backButton, forwardButton, toggleButton]);
		expect(container.querySelector("[data-sidebar-brand]")).not.toBeNull();
		expect(container.querySelector("[data-brand-label]")).not.toBeNull();
	});

	it("places the open header in the top-left corner in preview and puts arrows beside traffic lights on desktop macOS", () => {
		const { container, rerender } = render(<TitlebarNav />);
		const nav = screen.getByRole("navigation", { name: "Window navigation" });
		expect(nav).not.toHaveClass("left-titlebar-cluster-left");
		expect(nav).toHaveClass("left-[19px]", "top-0", "h-traffic-light-clearance");

		document.documentElement.dataset.aoPlatform = "darwin";
		rerender(
			<TooltipProvider>
				<TitlebarNav />
			</TooltipProvider>,
		);
		expect(nav).toHaveClass("left-[21px]", "top-traffic-light-clearance", "h-toolbar");
		expect(nav).not.toHaveClass("left-titlebar-cluster-left");
		const historySlot = container.querySelector<HTMLElement>('[data-slot="titlebar-history"]');
		expect(historySlot).toHaveClass("fixed", "top-0", "left-titlebar-cluster-left", "h-traffic-light-clearance");
		expect(historySlot?.hasAttribute("aria-hidden")).toBe(false);

		rerender(
			<TooltipProvider>
				<TitlebarNav isFullScreen />
			</TooltipProvider>,
		);
		expect(nav).toHaveClass("left-[21px]", "top-0", "h-toolbar");
		const fullscreenHistorySlot = container.querySelector<HTMLElement>('[data-slot="titlebar-history"]');
		expect(fullscreenHistorySlot).not.toHaveClass("fixed");
		expect(fullscreenHistorySlot?.hasAttribute("aria-hidden")).toBe(false);
	});

	it("shows active history arrows on Linux without traffic-light reserve", () => {
		mockIsMac.mockReturnValue(false);
		mockIsLinux.mockReturnValue(true);
		mockCanGoBack.mockReturnValue(true);
		render(<TitlebarNav />);
		const nav = screen.getByRole("navigation", { name: "Window navigation" });
		expect(nav).not.toHaveClass("left-titlebar-cluster-left");
		expect(nav).toHaveClass("top-0.75", "h-toolbar");
		expect(screen.getByRole("button", { name: "Go back" })).toBeEnabled();
		expect(screen.getByRole("button", { name: "Go forward" })).toBeInTheDocument();
	});

	it("keeps the collapsed layout unchanged (toggle then history arrows)", () => {
		document.documentElement.dataset.aoPlatform = "darwin";
		useUiStore.setState({ isSidebarOpen: false });
		const { container } = render(<TitlebarNav />);
		const nav = screen.getByRole("navigation", { name: "Window navigation" });
		const toggleButton = screen.getByRole("button", { name: "Expand sidebar" });
		const historySlot = container.querySelector<HTMLElement>('[data-slot="titlebar-history"]');
		const brandSlot = container.querySelector<HTMLElement>('[data-slot="titlebar-brand"]');

		expect(nav).toHaveAttribute("data-shell-titlebar", "collapsed");
		expect(nav).toHaveClass("left-titlebar-cluster-left", "top-0", "h-traffic-light-clearance");
		expect(brandSlot?.hasAttribute("aria-hidden")).toBe(true);
		expect(historySlot?.hasAttribute("aria-hidden")).toBe(false);
		expect(toggleButton.compareDocumentPosition(historySlot!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it("keeps upstream toggle-before-brand order when the shell is off", () => {
		mockShellEnabled.mockReturnValue(false);
		const { container } = render(<TitlebarNav />);
		const nav = screen.getByRole("navigation", { name: "Window navigation" });
		const toggleButton = screen.getByRole("button", { name: "Collapse sidebar" });
		const brandSlot = container.querySelector<HTMLElement>('[data-slot="titlebar-brand"]');
		const historySlot = container.querySelector<HTMLElement>('[data-slot="titlebar-history"]');

		expect(nav).not.toHaveAttribute("data-shell-titlebar");
		expect(nav).toHaveClass("left-titlebar-cluster-left");
		expect(historySlot?.hasAttribute("aria-hidden")).toBe(true);
		expect(toggleButton.compareDocumentPosition(brandSlot!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});
});
