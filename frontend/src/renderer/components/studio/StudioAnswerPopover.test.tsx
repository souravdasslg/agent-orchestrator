// Fork addition (Crew): unit tests for StudioAnswerPopover option selection, 1-9 hotkeys, and Answer in chat.

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CrewMember } from "../../types/crew";
import { StudioAnswerPopover } from "./StudioAnswerPopover";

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
				options={["Playwright, with axe for contrast", "Vitest with jsdom"]}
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
	});
});
