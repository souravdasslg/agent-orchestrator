import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CREW } from "../../lib/crew/crew-fixtures";
import type { CrewRelayPart } from "../../lib/crew/crew-relay-format";
import type { ConversationMessage } from "../../types/conversation";
import { QueuedNote } from "../chat/ChatTimelineItems";
import { CrewLiveContext } from "./CrewLiveContext";
import { CrewChatProvider } from "./CrewSessionTab";
import { crewLiveFixture } from "./crew-live-fixture";
import { CancelledCrewRelaysLine, CrewRelayMessages } from "./CrewRelayMessage";

const AT = "2026-12-22T09:00:00Z";
const room = (senderName: string, body: string, sequence = 7): CrewRelayPart => ({ kind: "room", sequence, senderName, body });

function renderInCrew(ui: React.ReactNode, onSelectMember = vi.fn()) {
	render(<CrewLiveContext.Provider value={crewLiveFixture({ members: DEFAULT_CREW, onSelectMember })}>{ui}</CrewLiveContext.Provider>);
	return onSelectMember;
}

describe("crew messages in a member's own chat", () => {
	it("draws every joined message, and the queued note once", () => {
		renderInCrew(
			<CrewRelayMessages
				createdAt={AT}
				parts={[
					room("Captain", "Run the suite."),
					{ kind: "handoff", sequence: 8, senderName: "Designer", body: "Wire up the modal." },
					{ kind: "text", body: "Typed while they waited" },
					{ kind: "notice", count: 3, first: 9, last: 11 },
				]}
				queuedNote={<span>Queued</span>}
			/>,
		);
		const cards = screen.getAllByTestId("crew-relay-message");
		expect(cards.map((card) => card.dataset.crewRelayKind)).toEqual(["room", "handoff"]);
		expect(cards[0].textContent).toContain("Run the suite.");
		expect(cards[0].textContent).not.toContain("Editing");
		expect(cards[1].textContent).toContain("Editing");
		expect(screen.getByTestId("crew-relay-text").textContent).toBe("Typed while they waited");
		expect(screen.getByTestId("crew-relay-notice").textContent).toContain("3 new crew messages#9–#11");
		expect(screen.getAllByText("Queued")).toHaveLength(1);
	});

	it("opens the sender's chat, and names the person using the app as You without a robot", () => {
		const onSelectMember = renderInCrew(<CrewRelayMessages createdAt={AT} parts={[room("Captain", "Hi"), room("User", "Stop there", 8)]} />);
		fireEvent.click(screen.getByRole("button", { name: "Captain" }));
		expect(onSelectMember).toHaveBeenCalledWith("captain");
		const mine = screen.getAllByTestId("crew-relay-message")[1];
		expect(within(mine).getByText("You")).toBeTruthy();
		expect(mine.textContent).not.toContain("User");
		expect(mine.querySelector(".icon-bot")).toBeNull();
	});

	it("does not take a member named User for the person using the app", () => {
		const members = [{ ...DEFAULT_CREW[1]!, id: "tester", name: "User" }];
		render(
			<CrewLiveContext.Provider value={crewLiveFixture({ members })}>
				<CrewRelayMessages createdAt={AT} senderSessionId="s-tester" parts={[room("User", "From the member")]} />
				<CrewRelayMessages createdAt={AT} parts={[room("User", "From the person", 8)]} />
			</CrewLiveContext.Provider>,
		);
		const [member, person] = screen.getAllByTestId("crew-relay-message");
		expect(within(member!).getByRole("button", { name: "User" })).toBeTruthy();
		expect(within(person!).getByText("You")).toBeTruthy();
	});

	it("does not promise a waiting message will go when the agent finishes, as it may wait for its turn to edit", () => {
		const { rerender } = render(<QueuedNote />);
		expect(document.body.textContent).toContain("sends when the agent finishes");
		rerender(
			<CrewLiveContext.Provider value={crewLiveFixture()}>
				<CrewChatProvider sessionId="s-qa"><QueuedNote /></CrewChatProvider>
			</CrewLiveContext.Provider>,
		);
		expect(document.body.textContent).toBe("Queued");
	});

	it("keeps the live state closed until asked", () => {
		renderInCrew(<CrewRelayMessages createdAt={AT} parts={[{ kind: "room", sequence: 7, senderName: "Captain", body: "Hi", liveState: "Builder=working (pen)" }]} />);
		const card = screen.getByTestId("crew-relay-message");
		expect(card.textContent).not.toContain("Builder=working");
		fireEvent.click(within(card).getByRole("button", { name: "Live crew state" }));
		expect(card.textContent).toContain("Builder=working (pen)");
	});

	it("counts a cancelled run by message and shows it when open", () => {
		const raw = (sequence: number) => `[Crew room · job j1 · #${sequence} · from Captain]\nMessage ${sequence}\n\nReply in the room with \`ao crew say\`.`;
		const item = (id: string, text: string): ConversationMessage => ({
			kind: "message", id, sequence: 1, revision: 0, role: "user", origin: "automation", streaming: false, createdAt: AT, text,
		});
		const items = [item("m1", `${raw(7)}\n\n---\n\n${raw(8)}`), item("m2", raw(9))];
		const onOpenChange = vi.fn();
		const view = render(<CancelledCrewRelaysLine items={items} open={false} onOpenChange={onOpenChange} />);
		expect(screen.queryAllByTestId("crew-relay-message")).toHaveLength(0);
		fireEvent.click(screen.getByRole("button", { name: "3 cancelled crew messages" }));
		expect(onOpenChange).toHaveBeenCalledWith(true);
		view.rerender(<CancelledCrewRelaysLine items={items} open onOpenChange={onOpenChange} />);
		expect(screen.getAllByTestId("crew-relay-message")).toHaveLength(3);
		expect(document.querySelector('[data-chat-focus-id="m2"]')).not.toBeNull();
	});
});
