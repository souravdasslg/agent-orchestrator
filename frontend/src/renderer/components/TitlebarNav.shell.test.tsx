// Fork addition (Shell). Verifies shell titlebar header layout: logo first in
// the corner (no macOS traffic-light reserve in browser preview or on Linux),
// sidebar toggle pinned to the right end of the sidebar when open, unchanged
// collapsed layout, and untouched upstream order when the shell is off.

import { render as rtlRender, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "../stores/ui-store";
import { TooltipProvider } from "./ui/tooltip";

function render(ui: ReactElement) {
	return rtlRender(<TooltipProvider>{ui}</TooltipProvider>);
}

const { history, mockShellEnabled, mockIsMac, mockIsLinux } = vi.hoisted(() => ({
	history: {
		back: vi.fn(),
		forward: vi.fn(),
		location: { state: { __TSR_index: 0 } },
		subscribe: vi.fn(() => () => undefined),
	},
	mockShellEnabled: vi.fn(() => true),
	mockIsMac: vi.fn(() => true),
	mockIsLinux: vi.fn(() => false),
}));

vi.mock("@tanstack/react-router", () => ({
	useCanGoBack: () => false,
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

	it("puts the logo before the toggle in DOM and tab order, with toggle in the end slot when sidebar is open", () => {
		const { container } = render(<TitlebarNav />);
		const nav = screen.getByRole("navigation", { name: "Window navigation" });
		const brandSlot = container.querySelector<HTMLElement>('[data-slot="titlebar-brand"]');
		const toggleSlot = container.querySelector<HTMLElement>('[data-slot="titlebar-toggle"]');
		const brandButton = screen.getByRole("button", { name: "Go to home" });
		const toggleButton = screen.getByRole("button", { name: "Collapse sidebar" });

		expect(brandSlot).not.toBeNull();
		expect(toggleSlot).not.toBeNull();
		expect(nav).toHaveAttribute("data-shell-titlebar", "open");
		expect(brandSlot!.compareDocumentPosition(toggleSlot!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(toggleSlot).toContainElement(toggleButton);
		expect(toggleSlot).toHaveClass("ml-auto");

		const tabbables = tabbableButtons(nav);
		expect(tabbables).toEqual([brandButton, toggleButton]);
		expect(container.querySelector("[data-sidebar-brand]")).not.toBeNull();
		expect(container.querySelector("[data-brand-label]")).not.toBeNull();
	});

	it("places the open header in the top-left corner in preview and below traffic lights on desktop macOS", () => {
		const { rerender } = render(<TitlebarNav />);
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

		rerender(
			<TooltipProvider>
				<TitlebarNav isFullScreen />
			</TooltipProvider>,
		);
		expect(nav).toHaveClass("left-[21px]", "top-0", "h-toolbar");
	});

	it("uses the sidebar left inset without traffic-light reserve on Linux", () => {
		mockIsMac.mockReturnValue(false);
		mockIsLinux.mockReturnValue(true);
		render(<TitlebarNav />);
		const nav = screen.getByRole("navigation", { name: "Window navigation" });
		expect(nav).not.toHaveClass("left-titlebar-cluster-left");
		expect(nav).toHaveClass("top-0.75", "h-toolbar");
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

		expect(nav).not.toHaveAttribute("data-shell-titlebar");
		expect(nav).toHaveClass("left-titlebar-cluster-left");
		expect(toggleButton.compareDocumentPosition(brandSlot!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});
});
