// Fork addition (Shell). Unit tests for usePageEscape and its yield/fallback rules.

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../../components/ui/hover-card";
import { useUiStore } from "../../stores/ui-store";
import {
	dismissRunningTurn,
	isEditableElement,
	isOverlayLayerOpen,
	PAGE_ESCAPE_ROOT_ATTR,
	usePageEscape,
	type UsePageEscapeOptions,
} from "./page-escape";

const { mockRouter } = vi.hoisted(() => ({
	mockRouter: {
		history: {
			canGoBack: vi.fn(() => true),
			back: vi.fn(),
		},
		navigate: vi.fn(),
		state: {
			location: {
				pathname: "/plans",
			},
		},
	},
}));

vi.mock("@tanstack/react-router", () => ({
	useRouter: () => mockRouter,
}));

function PageHarness(props: UsePageEscapeOptions) {
	usePageEscape(props);
	return <div data-testid="page-body">Page</div>;
}

function resetUiStore() {
	useUiStore.setState({
		isCommandPaletteOpen: false,
		settingsModal: null,
		archiveModal: null,
		firstRunOnboardingOpen: false,
		updateInstallPromptOpen: false,
	});
}

describe("dismissRunningTurn", () => {
	afterEach(() => {
		document.body.innerHTML = "";
	});

	it("stops the running turn before Esc leaves the page", () => {
		mockRouter.history.back.mockReset();
		const onStop = vi.fn();
		const page = (running: boolean) => (
			<div data-chat-find-scope="">
				<PageHarness onDismissLayer={dismissRunningTurn} />
				{running ? <button type="button" data-telemetry-id="composer.stop" onClick={onStop}>Stop</button> : null}
			</div>
		);
		const { rerender } = render(page(true));
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(onStop).toHaveBeenCalledOnce();
		expect(mockRouter.history.back).not.toHaveBeenCalled();
		rerender(page(false));
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(mockRouter.history.back).toHaveBeenCalledOnce();
	});
});

describe("usePageEscape", () => {
	beforeEach(() => {
		mockRouter.history.canGoBack.mockReset().mockReturnValue(true);
		mockRouter.history.back.mockReset();
		mockRouter.navigate.mockReset();
		mockRouter.state.location.pathname = "/plans";
		resetUiStore();
	});

	afterEach(() => {
		resetUiStore();
		document.body.innerHTML = "";
	});

	it("navigates back through router history when history exists", () => {
		render(<PageHarness />);
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(mockRouter.history.back).toHaveBeenCalledOnce();
		expect(mockRouter.navigate).not.toHaveBeenCalled();
	});

	it("falls back to Home when there is no router history, and is a no-op on Home", () => {
		mockRouter.history.canGoBack.mockReturnValue(false);
		const { unmount } = render(<PageHarness />);
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(mockRouter.history.back).not.toHaveBeenCalled();
		expect(mockRouter.navigate).toHaveBeenCalledWith({ to: "/" });

		mockRouter.navigate.mockReset();
		mockRouter.state.location.pathname = "/";
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(mockRouter.navigate).not.toHaveBeenCalled();
		unmount();
	});

	it("does nothing when disabled", () => {
		render(<PageHarness enabled={false} />);
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(mockRouter.history.back).not.toHaveBeenCalled();
		expect(mockRouter.navigate).not.toHaveBeenCalled();
	});

	it.each([
		{ label: "command bar", patch: { isCommandPaletteOpen: true } },
		{ label: "settings overlay", patch: { settingsModal: { scope: "global" as const, section: "general" as const } } },
		{ label: "archive modal", patch: { archiveModal: { nonce: 1 } } },
		{ label: "first-run onboarding", patch: { firstRunOnboardingOpen: true } },
		{ label: "update install prompt", patch: { updateInstallPromptOpen: true } },
	])("yields when $label is open in the UI store", ({ patch }) => {
		useUiStore.setState(patch);
		render(<PageHarness />);
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(mockRouter.history.back).not.toHaveBeenCalled();
		expect(mockRouter.navigate).not.toHaveBeenCalled();
	});

	it.each([
		{ label: "open dialog", html: '<div role="dialog" data-state="open">Dialog</div>' },
		{ label: "open alertdialog", html: '<div role="alertdialog" data-state="open">Confirm</div>' },
		{ label: "open menu", html: '<div role="menu" data-state="open">Menu</div>' },
		{ label: "open popover", html: '<div data-slot="popover-content" data-state="open">Popover</div>' },
		{ label: "open select", html: '<div data-slot="select-content" data-state="open">Select</div>' },
		{ label: "open sheet", html: '<div data-slot="sheet-content" data-state="open">Sheet</div>' },
		{ label: "open command dialog", html: '<div data-slot="command-dialog-content" data-state="open">Cmd</div>' },
		{ label: "open popper overlay", html: '<div data-radix-popper-content-wrapper><div data-state="open">Overlay</div></div>' },
		{ label: "non-Radix dialog", html: '<div role="dialog">Modal</div>' },
		{ label: "non-Radix menu", html: '<div role="menu">Layer menu</div>' },
		{ label: "non-Radix listbox", html: '<div role="listbox">Choices</div>' },
	])("yields when $label is open in the DOM", ({ html }) => {
		render(<PageHarness />);
		const host = document.createElement("div");
		host.innerHTML = html;
		document.body.append(host);

		expect(isOverlayLayerOpen()).toBe(true);
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(mockRouter.history.back).not.toHaveBeenCalled();
	});

	it("still yields when an overlay unmounts on document bubble without calling preventDefault, then navigates on the next Escape", () => {
		render(<PageHarness />);
		const menu = document.createElement("div");
		menu.setAttribute("role", "menu");
		menu.setAttribute("data-state", "open");
		document.body.append(menu);

		const dismissWithoutPrevent = (event: KeyboardEvent) => {
			if (event.key === "Escape") menu.remove();
		};
		document.addEventListener("keydown", dismissWithoutPrevent);
		try {
			fireEvent.keyDown(document.body, { key: "Escape" });
			expect(document.querySelector('[role="menu"]')).toBeNull();
			expect(mockRouter.history.back).not.toHaveBeenCalled();

			fireEvent.keyDown(document.body, { key: "Escape" });
			expect(mockRouter.history.back).toHaveBeenCalledOnce();
		} finally {
			document.removeEventListener("keydown", dismissWithoutPrevent);
		}
	});

	it("ignores closing overlays, tooltips, hidden activities, and full-page dialog roots", () => {
		render(<PageHarness />);
		const fixture = document.createElement("div");
		fixture.innerHTML = [
			'<div role="dialog" data-state="closed">Closing</div>',
			'<div data-radix-popper-content-wrapper><div data-slot="tooltip-content" data-state="instant-open"><span role="tooltip">Tip</span></div></div>',
			'<div style="display: none"><div role="dialog">Hidden activity</div></div>',
			`<div role="dialog" ${PAGE_ESCAPE_ROOT_ATTR}="">Full page</div>`,
		].join("");
		document.body.append(fixture);

		expect(isOverlayLayerOpen()).toBe(false);
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(mockRouter.history.back).toHaveBeenCalledOnce();
	});

	it("dismisses an open hover card first and navigates back on the next Escape", async () => {
		function HoverHarness() {
			usePageEscape();
			return (
				<HoverCard defaultOpen>
					<HoverCardTrigger asChild>
						<button type="button">Trigger</button>
					</HoverCardTrigger>
					<HoverCardContent>
						<div data-testid="esc-hover-card">Preview</div>
					</HoverCardContent>
				</HoverCard>
			);
		}
		render(<HoverHarness />);
		await waitFor(() => expect(screen.getByTestId("esc-hover-card")).toBeInTheDocument());

		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(mockRouter.history.back).not.toHaveBeenCalled();
		await waitFor(() => expect(screen.queryByTestId("esc-hover-card")).toBeNull());

		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(mockRouter.history.back).toHaveBeenCalledOnce();
	});

	it.each([
		{ label: "input", create: () => document.createElement("input") },
		{ label: "textarea", create: () => document.createElement("textarea") },
		{ label: "select", create: () => document.createElement("select") },
		{
			label: "contenteditable child",
			create: () => {
				const host = document.createElement("div");
				host.setAttribute("contenteditable", "true");
				host.tabIndex = 0;
				const child = document.createElement("span");
				host.append(child);
				return { root: host, target: child, focusEl: host };
			},
		},
		{
			label: "ARIA textbox",
			create: () => {
				const el = document.createElement("div");
				el.setAttribute("role", "textbox");
				el.tabIndex = 0;
				return el;
			},
		},
		{
			label: "xterm container",
			create: () => {
				const host = document.createElement("div");
				host.className = "xterm";
				const screenEl = document.createElement("div");
				screenEl.tabIndex = 0;
				host.append(screenEl);
				return { root: host, target: screenEl };
			},
		},
	])("yields when Escape originates inside $label", ({ create }) => {
		render(<PageHarness />);
		const built = create();
		const root = "root" in built ? built.root : built;
		const target = "target" in built ? built.target : built;
		const focusEl = "focusEl" in built ? built.focusEl : target;
		document.body.append(root);
		focusEl.focus();

		expect(isEditableElement(target)).toBe(true);
		fireEvent.keyDown(target, { key: "Escape" });
		fireEvent.keyDown(window, { key: "Escape" });
		expect(mockRouter.history.back).not.toHaveBeenCalled();
	});

	it("does not treat contenteditable=false as editable", () => {
		const el = document.createElement("div");
		el.setAttribute("contenteditable", "false");
		document.body.append(el);
		expect(isEditableElement(el)).toBe(false);
	});

	it("respects chat turn-stop Escape (defaultPrevented) and navigates back once idle", () => {
		let turnRunning = true;
		const onStopTurn = vi.fn(() => {
			turnRunning = false;
		});
		function ChatHarness() {
			usePageEscape();
			return (
				<section
					tabIndex={0}
					data-testid="chat-surface"
					onKeyDown={(event) => {
						if (event.key === "Escape" && turnRunning) {
							event.preventDefault();
							onStopTurn();
						}
					}}
				>
					Chat
				</section>
			);
		}
		render(<ChatHarness />);
		const chat = screen.getByTestId("chat-surface");
		chat.focus();

		fireEvent.keyDown(chat, { key: "Escape" });
		expect(onStopTurn).toHaveBeenCalledOnce();
		expect(mockRouter.history.back).not.toHaveBeenCalled();

		fireEvent.keyDown(chat, { key: "Escape" });
		expect(mockRouter.history.back).toHaveBeenCalledOnce();
	});

	it("yields to IME composition, modified Escape, and held key repeats", () => {
		render(<PageHarness />);
		fireEvent.keyDown(document.body, { key: "Escape", isComposing: true });
		fireEvent.keyDown(document.body, { key: "Escape", keyCode: 229 });
		fireEvent.keyDown(document.body, { key: "Escape", metaKey: true });
		fireEvent.keyDown(document.body, { key: "Escape", ctrlKey: true });
		fireEvent.keyDown(document.body, { key: "Escape", altKey: true });
		fireEvent.keyDown(document.body, { key: "Escape", shiftKey: true });
		fireEvent.keyDown(document.body, { key: "Escape", repeat: true });
		expect(mockRouter.history.back).not.toHaveBeenCalled();
	});

	it("calls onDismissLayer before navigating back", () => {
		let localLayerOpen = true;
		const onDismissLayer = vi.fn(() => {
			if (!localLayerOpen) return false;
			localLayerOpen = false;
			return true;
		});
		render(<PageHarness onDismissLayer={onDismissLayer} />);

		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(onDismissLayer).toHaveBeenCalledTimes(1);
		expect(mockRouter.history.back).not.toHaveBeenCalled();

		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(onDismissLayer).toHaveBeenCalledTimes(2);
		expect(mockRouter.history.back).toHaveBeenCalledOnce();
	});
});
