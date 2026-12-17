import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORK_SHORTCUTS } from "../../../shared/fork-shortcuts";
import { shortcutLabelKeys } from "../../i18n/key-maps";
import { enMessages } from "../../i18n/messages";
import { useKeybindingsStore } from "../../stores/keybindings-store";
import { useUiStore } from "../../stores/ui-store";
import { KeyboardShortcutsDialog } from "../KeyboardShortcutsDialog";
import { TooltipProvider } from "../ui/tooltip";
import { ForkKeyboardShortcutsDialog } from "./ForkKeyboardShortcutsDialog";

const shellFlag = vi.hoisted(() => ({ enabled: true }));

vi.mock("../../lib/shell/shell-flag", () => ({
	shellEnabled: () => shellFlag.enabled,
}));

function renderSheet(props: Partial<Parameters<typeof ForkKeyboardShortcutsDialog>[0]> = {}) {
	return render(
		<TooltipProvider>
			<ForkKeyboardShortcutsDialog open onOpenChange={vi.fn()} isMac {...props} />
		</TooltipProvider>,
	);
}

function rowById(id: string): HTMLElement {
	const element = document.querySelector<HTMLElement>(`[data-shortcut-row="${id}"]`);
	if (!element) throw new Error(`Missing shortcut row ${id}`);
	return element;
}

describe("ForkKeyboardShortcutsDialog", () => {
	beforeEach(() => {
		shellFlag.enabled = true;
		useKeybindingsStore.setState({ overrides: {}, loaded: true });
		useUiStore.setState({
			developerMode: false,
			chatSendKeyMode: "enter",
			chatFollowUpMode: "queue",
		});
	});

	afterEach(() => {
		shellFlag.enabled = true;
	});

	it("renders all six sections in a three-column layout with Builder HQ vocabulary and no planned Studio keys", () => {
		useUiStore.setState({ developerMode: true });
		renderSheet({ isMac: true });

		const dialog = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
		expect(dialog).toBeInTheDocument();
		expect(screen.getByTestId("fork-shortcuts-grid")).toBeInTheDocument();

		const expectedSections = [
			"General",
			"Panels",
			"In a project",
			"Go to",
			"Session",
			"Chat, terminal and page preview",
		];
		for (const heading of expectedSections) {
			expect(within(dialog).getByRole("group", { name: heading })).toBeInTheDocument();
		}

		for (const { id } of FORK_SHORTCUTS) {
			const label = enMessages[shortcutLabelKeys[id] as keyof typeof enMessages] as string;
			expect(within(dialog).getAllByText(label), `${id} (${label})`).toHaveLength(1);
		}

		expect(within(rowById("command-palette")).getByText("Command bar")).toBeInTheDocument();
		expect(within(rowById("quick-open-file")).getByText("Find file")).toBeInTheDocument();
		expect(within(rowById("toggle-inspector")).getByText("Toggle details")).toBeInTheDocument();
		expect(within(rowById("open-orchestrator")).getByText("Open lead chat")).toBeInTheDocument();
		expect(within(rowById("previous-attention-session")).getByText("Previous session needing you")).toBeInTheDocument();
		expect(within(rowById("next-attention-session")).getByText("Next session needing you")).toBeInTheDocument();
		expect(within(rowById("context:reload")).getByText("Reload page preview")).toBeInTheDocument();

		const shortcutsRow = rowById("keyboard-shortcuts");
		expect(within(shortcutsRow).getByText("Shortcuts")).toBeInTheDocument();
		expect(within(shortcutsRow).getByText("?", { selector: "kbd" })).toBeInTheDocument();
		expect(within(shortcutsRow).getByText("or")).toBeInTheDocument();
		expect(within(shortcutsRow).getByText("/", { selector: "kbd" })).toBeInTheDocument();

		const needsYouRow = rowById("go-needs-you");
		expect(within(needsYouRow).getByText("Shift + Command + J")).toBeInTheDocument();
		const homeRow = rowById("go-home");
		expect(within(homeRow).getByText("Shift + Command + 0")).toBeInTheDocument();
		const mapRow = rowById("project-tab-map");
		expect(within(mapRow).getByText("Option + Command + 2")).toBeInTheDocument();

		const rowCount = dialog.querySelectorAll("[data-shortcut-row]").length;
		expect(screen.getByTestId("fork-shortcuts-readout")).toHaveTextContent(`? or ⌘/ · ${rowCount} keys`);

		const fullText = dialog.textContent ?? "";
		expect(fullText).not.toMatch(/\b(inspector|orchestrator|command palette|needs attention|reload browser|quick open file)\b/i);
		expect(fullText).not.toMatch(/\b(Hand over|Stop turn|Open in app)\b/);
	});

	it("renders Windows/Linux bindings and hides Dictate when developerMode is off", () => {
		renderSheet({ isMac: false });

		expect(document.querySelector('[data-shortcut-row="dictate"]')).toBeNull();
		expect(screen.getByTestId("fork-shortcuts-readout")).toHaveTextContent("? or Ctrl+/ ·");
		expect(within(rowById("go-home")).getByText("Ctrl + Shift + 0")).toBeInTheDocument();
		expect(within(rowById("go-needs-you")).getByText("Ctrl + Shift + J")).toBeInTheDocument();
		expect(within(rowById("history-back")).getByText("Alt + Left")).toBeInTheDocument();
	});

	it("filters shortcuts by label, section name, and key chords, and clears search on close", () => {
		const { rerender } = renderSheet({ isMac: true });
		const search = screen.getByRole("searchbox", { name: "Search commands or keys" });

		fireEvent.change(search, { target: { value: "details" } });
		expect(screen.getByText("Toggle details")).toBeInTheDocument();
		expect(screen.queryByText("Home")).toBeNull();

		fireEvent.change(search, { target: { value: "in a project" } });
		expect(screen.getByText("Board")).toBeInTheDocument();
		expect(screen.getByText("Open lead chat")).toBeInTheDocument();
		expect(screen.queryByText("Home")).toBeNull();

		fireEvent.change(search, { target: { value: "cmd shift j" } });
		expect(screen.getByText("Needs you")).toBeInTheDocument();
		expect(screen.queryByText("Board")).toBeNull();

		fireEvent.change(search, { target: { value: "?" } });
		expect(screen.getByText("Shortcuts")).toBeInTheDocument();

		fireEvent.change(search, { target: { value: "no-such-command-xyz" } });
		expect(screen.getByRole("status")).toHaveTextContent("No matching commands.");

		rerender(
			<TooltipProvider>
				<ForkKeyboardShortcutsDialog open={false} onOpenChange={vi.fn()} isMac />
			</TooltipProvider>,
		);
		rerender(
			<TooltipProvider>
				<ForkKeyboardShortcutsDialog open onOpenChange={vi.fn()} isMac />
			</TooltipProvider>,
		);
		expect(screen.getByRole("searchbox", { name: "Search commands or keys" })).toHaveValue("");
	});

	it("reflects custom keybindings from the store and wires Customize and Close", () => {
		useKeybindingsStore.setState({
			overrides: {
				"go-needs-you": [{ key: "y", ctrl: false, meta: true, shift: true, alt: false }],
			},
			loaded: true,
		});
		const onCustomize = vi.fn();
		const onOpenChange = vi.fn();
		renderSheet({ isMac: true, onCustomize, onOpenChange });

		expect(within(rowById("go-needs-you")).getByText("Shift + Command + Y")).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "Customize" }));
		expect(onCustomize).toHaveBeenCalledOnce();

		fireEvent.click(screen.getByRole("button", { name: "Close" }));
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});

	it("opens on bare ? outside inputs and yields inside inputs, composer, terminals, and open dialogs", () => {
		const onOpenChange = vi.fn();
		render(
			<TooltipProvider>
				<div>
					<button type="button">Board button</button>
					<textarea aria-label="Composer" />
					<div className="xterm">
						<div tabIndex={0} data-testid="xterm-node" />
					</div>
					<ForkKeyboardShortcutsDialog open={false} onOpenChange={onOpenChange} isMac />
				</div>
			</TooltipProvider>,
		);

		fireEvent.keyDown(screen.getByLabelText("Composer"), { key: "?", shiftKey: true });
		fireEvent.keyDown(screen.getByTestId("xterm-node"), { key: "?", shiftKey: true });
		expect(onOpenChange).not.toHaveBeenCalled();

		fireEvent.keyDown(screen.getByRole("button", { name: "Board button" }), { key: "?", shiftKey: true });
		expect(onOpenChange).toHaveBeenCalledWith(true);

		// Yield while another dialog is open.
		onOpenChange.mockClear();
		const otherDialog = document.createElement("div");
		otherDialog.setAttribute("role", "dialog");
		otherDialog.setAttribute("data-state", "open");
		document.body.appendChild(otherDialog);
		try {
			fireEvent.keyDown(screen.getByRole("button", { name: "Board button" }), { key: "?", shiftKey: true });
			expect(onOpenChange).not.toHaveBeenCalled();
		} finally {
			otherDialog.remove();
		}
	});

	it("delegates via KeyboardShortcutsDialog when shell is enabled and preserves upstream when shell is off", () => {
		shellFlag.enabled = true;
		const { unmount } = render(
			<TooltipProvider>
				<KeyboardShortcutsDialog open onOpenChange={vi.fn()} isMac />
			</TooltipProvider>,
		);
		expect(screen.getByTestId("fork-shortcuts-dialog")).toBeInTheDocument();
		expect(screen.getByText("Toggle details")).toBeInTheDocument();
		unmount();

		shellFlag.enabled = false;
		const onOpenChange = vi.fn();
		render(
			<TooltipProvider>
				<button type="button">Outside</button>
				<KeyboardShortcutsDialog open={false} onOpenChange={onOpenChange} isMac />
			</TooltipProvider>,
		);
		fireEvent.keyDown(screen.getByRole("button", { name: "Outside" }), { key: "?", shiftKey: true });
		expect(onOpenChange).not.toHaveBeenCalled();
	});
});
