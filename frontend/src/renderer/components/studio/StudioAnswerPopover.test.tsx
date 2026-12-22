// Fork addition (Crew): unit tests for StudioAnswerPopover option selection, 1-9 hotkeys, and Answer in chat.

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CrewMember } from "../../types/crew";
import { extractPromptAndOptions, StudioAnswerPopover } from "./StudioAnswerPopover";

const qa: CrewMember = {
	id: "qa",
	role: "member",
	name: "QA",
	look: "teal.listener",
	description: "Tests changes",
	instructions: "",
	callWhen: [],
	access: "writes",
};

describe("StudioAnswerPopover", () => {
	it("renders question and options, submits option via 1-9 key or click, and supports Answer in chat", () => {
		const onSubmit = vi.fn();
		const onAnswerInChat = vi.fn();
		const onClose = vi.fn();

		render(
			<StudioAnswerPopover
				member={qa}
				jobTitle="Dark mode for the editor"
				question="Which runner should the contrast tests use?"
				options={[
					{ label: "Playwright, with axe for contrast", value: "Playwright, with axe for contrast" },
					{ label: "Vitest with jsdom", value: "Vitest with jsdom" },
				]}
				anchor={{ x: 748, y: 354 }}
				onSubmit={onSubmit}
				onAnswerInChat={onAnswerInChat}
				onClose={onClose}
			/>,
		);

		expect(screen.getByTestId("studio-answer-popover")).toBeTruthy();
		expect(screen.getByText("Which runner should the contrast tests use?")).toBeTruthy();

		// Hotkey 2 picks option 2 and submits.
		fireEvent.keyDown(document.body, { key: "2" });
		expect(onSubmit).toHaveBeenCalledWith("Vitest with jsdom");

		// Clicking Answer in chat hands off to the member's Chat tab.
		fireEvent.click(screen.getByRole("button", { name: /Answer in chat/ }));
		expect(onAnswerInChat).toHaveBeenCalledOnce();

		// Close button and Escape both invoke onClose.
		fireEvent.click(screen.getByRole("button", { name: "Close" }));
		expect(onClose).toHaveBeenCalledTimes(1);
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(2);
	});

	it("preserves oneOf const values, guards 1-9 hotkeys while busy, and displays inline errors", () => {
		const extracted = extractPromptAndOptions({
			id: "act-1",
			kind: "user_input",
			requestId: "req-1",
			summary: "Pick runner",
			detail: {
				message: "Pick runner",
				schema: {
					properties: {
						runner: {
							oneOf: [
								{ const: "playwright_axe", title: "Playwright with axe" },
								{ const: "vitest_jsdom", title: "Vitest with jsdom" },
							],
						},
					},
				},
			},
		} as never);
		expect(extracted.options).toEqual([
			{ label: "Playwright with axe", value: "playwright_axe" },
			{ label: "Vitest with jsdom", value: "vitest_jsdom" },
		]);

		const onSubmit = vi.fn();
		const props = {
			member: qa,
			jobTitle: "Dark mode",
			question: "Pick runner",
			options: extracted.options,
			anchor: { x: 748, y: 354 },
			onSubmit,
			onAnswerInChat: vi.fn(),
			onClose: vi.fn(),
		};
		const { rerender } = render(<StudioAnswerPopover {...props} busy error="Daemon rejected input" />);
		expect(screen.getByTestId("studio-answer-error").textContent).toBe("Daemon rejected input");
		fireEvent.keyDown(document.body, { key: "1" });
		expect(onSubmit).not.toHaveBeenCalled();

		rerender(<StudioAnswerPopover {...props} busy={false} />);
		fireEvent.keyDown(document.body, { key: "1" });
		expect(onSubmit).toHaveBeenCalledWith("playwright_axe");
	});
});
