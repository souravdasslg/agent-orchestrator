import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShellBoardEmpty, ShellBoardFooter, ShellBoardToolbar } from "./ShellBoardChrome";

afterEach(() => {
	cleanup();
});

describe("ShellBoardChrome", () => {
	it("renders the toolbar search slot and shortcut hints", () => {
		render(<ShellBoardToolbar search={<input aria-label="Filter board" />} showLeadHint />);
		const toolbar = screen.getByTestId("shell-board-toolbar");
		expect(toolbar).toBeInTheDocument();
		expect(screen.getByLabelText("Filter board")).toBeInTheDocument();
		expect(toolbar).toHaveTextContent("New session");
		expect(toolbar).toHaveTextContent("Open lead chat");
	});

	it("hides the Open lead chat hint for guest boards", () => {
		render(<ShellBoardToolbar search={<input aria-label="Filter board" />} showLeadHint={false} />);
		const toolbar = screen.getByTestId("shell-board-toolbar");
		expect(toolbar).toHaveTextContent("New session");
		expect(toolbar).not.toHaveTextContent("Open lead chat");
	});

	it("renders four empty lanes, No sessions yet copy, and a New session CTA", async () => {
		const onNewSession = vi.fn();
		render(<ShellBoardEmpty onNewSession={onNewSession} />);

		const lanes = screen.getByTestId("shell-board-empty-lanes");
		expect(lanes).toHaveTextContent("Working0");
		expect(lanes).toHaveTextContent("Checking0");
		expect(lanes).toHaveTextContent("Your turn0");
		expect(lanes).toHaveTextContent("Ready to merge0");

		expect(screen.getByRole("heading", { level: 2, name: "No sessions yet" })).toBeInTheDocument();
		expect(
			screen.getByText("Describe the work. The lead plans it, starts sessions and tracks them here."),
		).toBeInTheDocument();

		const cta = screen.getByTestId("board-empty-new-session");
		await userEvent.click(cta);
		expect(onNewSession).toHaveBeenCalledTimes(1);
	});

	it("hides the empty-board New session button for guests", () => {
		render(<ShellBoardEmpty guest onNewSession={vi.fn()} />);
		expect(screen.queryByTestId("board-empty-new-session")).toBeNull();
	});

	it("renders the board Archive footer with count and invokes onOpenArchive without dialog popup semantics", async () => {
		const onOpenArchive = vi.fn();
		render(<ShellBoardFooter archivedCount={12} onOpenArchive={onOpenArchive} />);

		const button = screen.getByRole("button", { name: "Archive, 12" });
		expect(button).not.toHaveAttribute("aria-haspopup");
		expect(screen.getByTestId("board-archive-count")).toHaveTextContent("12");

		await userEvent.click(button);
		expect(onOpenArchive).toHaveBeenCalledTimes(1);
	});
});
