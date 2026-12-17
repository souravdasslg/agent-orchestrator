import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useShortcutSheetBareKey } from "../../lib/shell/shortcut-sheet-key";

function BareKeyHarness({ onOpen, enabled = true }: { onOpen: () => void; enabled?: boolean }) {
	useShortcutSheetBareKey(onOpen, enabled);
	return (
		<div>
			<button type="button">Outside control</button>
			<input aria-label="Text input" />
			<textarea aria-label="Composer" />
			<div contentEditable suppressContentEditableWarning data-testid="editable">
				Editable
			</div>
			<div className="xterm">
				<div tabIndex={0} data-testid="terminal-inner">
					Terminal
				</div>
			</div>
		</div>
	);
}

describe("fork shortcuts in shortcut sheet and settings", () => {
	beforeEach(() => {
		vi.stubEnv("VITE_AO_SHELL", "1");
		window.localStorage.setItem("ao.shell", "1");
		vi.resetModules();
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		window.localStorage.removeItem("ao.shell");
		vi.resetModules();
	});

	it("lists every fork shortcut in the shortcut sheet with macOS keys when shell is enabled", async () => {
		const [{ KeyboardShortcutsDialog }, { TooltipProvider }, { FORK_SHORTCUTS }, { shortcutLabelKeys }, { enMessages }, { useKeybindingsStore }] =
			await Promise.all([
				import("../KeyboardShortcutsDialog"),
				import("../ui/tooltip"),
				import("../../../shared/fork-shortcuts"),
				import("../../i18n/key-maps"),
				import("../../i18n/messages"),
				import("../../stores/keybindings-store"),
			]);

		useKeybindingsStore.setState({ overrides: {}, loaded: true });
		render(
			<TooltipProvider>
				<KeyboardShortcutsDialog open onOpenChange={vi.fn()} isMac />
			</TooltipProvider>,
		);

		for (const { id } of FORK_SHORTCUTS) {
			const label = enMessages[shortcutLabelKeys[id] as keyof typeof enMessages] as string;
			expect(screen.getAllByText(label), `${id} (${label})`).toHaveLength(1);
		}

		const needsYouRow = screen.getByText("Needs you").closest("[data-shortcut-row]") as HTMLElement;
		expect(within(needsYouRow).getByText("Shift + Command + J")).toBeInTheDocument();
		const homeRow = screen.getByText("Home").closest("[data-shortcut-row]") as HTMLElement;
		expect(within(homeRow).getByText("Shift + Command + 0")).toBeInTheDocument();
		const mapRow = screen.getByText("Map").closest("[data-shortcut-row]") as HTMLElement;
		expect(within(mapRow).getByText("Option + Command + 2")).toBeInTheDocument();
	});

	it("lists every fork shortcut in Settings > Shortcuts and persists overrides", async () => {
		const user = userEvent.setup();
		const [{ KeyboardShortcutsContent }, { TooltipProvider }, { FORK_SHORTCUTS }, { shortcutLabelKeys }, { enMessages }, { useKeybindingsStore }] =
			await Promise.all([
				import("../settings/KeyboardShortcutsContent"),
				import("../ui/tooltip"),
				import("../../../shared/fork-shortcuts"),
				import("../../i18n/key-maps"),
				import("../../i18n/messages"),
				import("../../stores/keybindings-store"),
			]);

		const persist = vi.fn(async (overrides) => overrides);
		const setRecording = vi.fn(async () => undefined);
		window.ao!.keybindings.set = persist;
		window.ao!.keybindings.setRecording = setRecording;
		useKeybindingsStore.setState({ overrides: {}, loaded: true });

		render(
			<TooltipProvider>
				<KeyboardShortcutsContent active isMac />
			</TooltipProvider>,
		);

		for (const { id } of FORK_SHORTCUTS) {
			const label = enMessages[shortcutLabelKeys[id] as keyof typeof enMessages] as string;
			expect(screen.getByRole("button", { name: `Change ${label}` })).toBeInTheDocument();
		}

		await user.click(screen.getByRole("button", { name: "Change Needs you" }));
		await waitFor(() => expect(setRecording).toHaveBeenCalledWith(true));
		fireEvent.keyDown(window, { key: "y", code: "KeyY", metaKey: true, shiftKey: true });

		await waitFor(() =>
			expect(useKeybindingsStore.getState().overrides["go-needs-you"]).toEqual([
				{ key: "y", ctrl: false, meta: true, shift: true, alt: false },
			]),
		);
	});
});

describe("useShortcutSheetBareKey", () => {
	it("triggers on question mark outside inputs and yields inside editable elements and terminals", () => {
		const onOpen = vi.fn();
		render(<BareKeyHarness onOpen={onOpen} enabled />);

		const button = screen.getByRole("button", { name: "Outside control" });
		fireEvent.keyDown(button, { key: "?", shiftKey: true });
		expect(onOpen).toHaveBeenCalledTimes(1);

		fireEvent.keyDown(screen.getByLabelText("Text input"), { key: "?", shiftKey: true });
		fireEvent.keyDown(screen.getByLabelText("Composer"), { key: "?", shiftKey: true });
		fireEvent.keyDown(screen.getByTestId("editable"), { key: "?", shiftKey: true });
		fireEvent.keyDown(screen.getByTestId("terminal-inner"), { key: "?", shiftKey: true });
		expect(onOpen).toHaveBeenCalledTimes(1);
	});

	it("stays inactive when disabled", () => {
		const onOpen = vi.fn();
		render(<BareKeyHarness onOpen={onOpen} enabled={false} />);

		fireEvent.keyDown(screen.getByRole("button", { name: "Outside control" }), { key: "?", shiftKey: true });
		expect(onOpen).not.toHaveBeenCalled();
	});
});
