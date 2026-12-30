// Fork addition (Team). The Team page: who is listed and what is said about
// them, and what it says when the team can't be seen.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberOffice } from "../../lib/studio/office-choice";
import { useTeamLink } from "../../lib/team/team-link";
import { TEAM_PROGRAM, teamStep } from "../../test/team-fixtures";
import { connectTeam, disconnectTeam, FakeStream, nothingRunning, stubTeamProgram, TEAM_ADDRESS } from "../../test/team-program";
import { useUiStore } from "../../stores/ui-store";
import { TooltipProvider } from "../ui/tooltip";
import { TeamPage } from "./TeamPage";

// The room draws with WebGL, which jsdom has not: the e2e specs cover it.
const room = vi.hoisted(() => ({ props: undefined as undefined | Record<string, never> }));
vi.mock("../studio/StudioRoom", () => ({
	default: (props: never) => {
		room.props = props;
		return null;
	},
}));

const MINUTE = 60_000;

async function openPage(view: "studio" | "list") {
	window.localStorage.setItem("ao.team.view", view);
	rememberOffice(false);
	render(
		<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
			<TooltipProvider>
				<TeamPage />
			</TooltipProvider>
		</QueryClientProvider>,
	);
}

async function openTeam(view: "studio" | "list", steps: Parameters<FakeStream["begin"]>[0] = [], hello?: Record<string, unknown>) {
	await openPage(view);
	await waitFor(() => expect(FakeStream.open).toHaveLength(1));
	FakeStream.current.begin(steps, hello);
}

const row = (id: string) => document.querySelector<HTMLElement>(`[data-team-person="${id}"]`);

beforeEach(() => {
	stubTeamProgram();
	connectTeam();
	useUiStore.setState({ settingsModal: null });
});

afterEach(() => {
	cleanup();
	disconnectTeam();
	window.localStorage.clear();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe("the team as a list", () => {
	it("lists everyone with what their agents do, and counts everyone but you", async () => {
		const now = Date.now();
		await openTeam("list", [
			teamStep({ at: now - 40 * MINUTE, person: "Kim", doing: "running" }),
			teamStep({ at: now - 1_000, person: "Sam", agent: "Claude", doing: "writing" }),
			teamStep({ at: now, person: "Me", you: true }),
		]);
		expect(FakeStream.current.url).toBe(`${TEAM_ADDRESS}/team/events`);
		expect(row("sam")).toHaveTextContent(/Sam.*Working.*Claude.*Writing code/);
		expect(row("kim")).toHaveTextContent(/Kim.*Quiet since \d\d:\d\d.*Last: running something/);
		expect(row("me")).toHaveTextContent(/^You/);
		expect(within(row("sam") as HTMLElement).getByRole("img", { name: "1 step in the last hour" })).toBeInTheDocument();
		expect(screen.getByTestId("team-counts")).toHaveTextContent("1 working, 1 not right now");
		expect(useTeamLink.getState().working).toBe(1);
		cleanup();
		expect(useTeamLink.getState().working).toBe(0);
		expect(FakeStream.current.readyState).toBe(FakeStream.CLOSED);
	});

	it("adds a new step at the top, and holds still while paused", async () => {
		await openTeam("list", [teamStep({ person: "Sam", doing: "reading" })]);
		const steps = () => within(screen.getByRole("region", { name: "Just now" })).getAllByRole("listitem").map(({ textContent }) => textContent?.replace(/^[\d:]+/, ""));
		FakeStream.current.tell(teamStep({ person: "Ada", doing: "searching" }));
		await waitFor(() => expect(steps()).toEqual(["AdaLooking through the code", "SamReading files"]));
		fireEvent.click(screen.getByRole("button", { name: "Pause" }));
		FakeStream.current.tell(teamStep({ person: "Kim", doing: "planning" }));
		await waitFor(() => expect(row("kim")).not.toBeNull());
		expect(steps()).toHaveLength(2);
		fireEvent.click(screen.getByRole("button", { name: "Continue" }));
		expect(steps()).toHaveLength(3);
	});

	it("shows what others typed as plain text", async () => {
		await openTeam("list", [teamStep({ person: "<img src=x onerror=alert(1)>" })]);
		expect(screen.getAllByText("<img src=x onerror=alert(1)>").length).toBeGreaterThan(0);
		expect(document.querySelector("img[src=x]")).toBeNull();
	});

	it("says when nobody has been seen yet", async () => {
		await openTeam("list");
		expect(screen.getByTestId("team-note")).toHaveTextContent("Nobody here yet");
		expect(screen.queryByTestId("team-counts")).toBeNull();
	});
});

describe("the team in the Studio", () => {
	it("puts you and everyone else in the room, and opens a person beside it", async () => {
		await openTeam("studio", [teamStep({ person: "Sam", doing: "writing" }), teamStep({ person: "Ada", state: "waiting" })]);
		const people = within(await screen.findByRole("list", { name: "Everyone on the team" })).getAllByRole("button");
		expect(people).toHaveLength(3);
		fireEvent.click(people[1]);
		const panel = screen.getByTestId("team-person");
		expect(panel).toHaveTextContent(/Sam.*Writing code, with Claude/);
		fireEvent.keyDown(document.body, { key: "]" });
		expect(screen.getByTestId("team-person")).toHaveTextContent(/Ada.*Waiting for an answer/);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByTestId("team-person")).toBeNull();
	});

	it("opens what you share from your own screen", async () => {
		await openTeam("studio");
		await waitFor(() => expect(room.props).toBeDefined());
		act(() => (room.props as unknown as { onPick: (pick: { kind: "changes" }) => void }).onPick({ kind: "changes" }));
		expect(useUiStore.getState().settingsModal).toMatchObject({ scope: "global", section: "teams" });
	});
});

describe("when the team can't be seen", () => {
	it("keeps everyone where they were and says since when", async () => {
		await openTeam("list", [teamStep({ person: "Sam" })]);
		FakeStream.current.breakDown();
		expect(screen.getByTestId("team-lost")).toHaveTextContent(/Lost the connection at \d\d:\d\d, trying again\./);
		expect(row("sam")).toHaveTextContent(/Last seen \d\d:\d\d/);
		expect(screen.queryByTestId("team-counts")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Try now" }));
		expect(FakeStream.open).toHaveLength(2);
		FakeStream.current.begin([teamStep({ person: "Sam" })]);
		expect(screen.queryByTestId("team-lost")).toBeNull();
		expect(row("sam")).toHaveTextContent("Working");
	});

	it("doesn't say in the room that anyone is at work", async () => {
		await openTeam("studio", [teamStep({ person: "Sam", doing: "writing" })]);
		const sam = () => within(screen.getByTestId("studio-crew-row")).getByRole("button", { name: /^Sam/ });
		await waitFor(() => expect(sam()).toHaveAttribute("data-mark", "working"));
		FakeStream.current.breakDown();
		expect(sam()).toHaveAttribute("data-mark", "off");
		expect(sam()).toHaveTextContent(/Last seen \d\d:\d\d/);
	});

	it("says when its program is closed, and comes back by itself", async () => {
		let running = false;
		stubTeamProgram(() => (running ? TEAM_PROGRAM : nothingRunning()));
		await openPage("list");
		expect(await screen.findByTestId("team-note")).toHaveTextContent("Night shift isn't running");
		expect(FakeStream.open).toHaveLength(0);
		running = true;
		fireEvent.click(screen.getByRole("button", { name: "Try again" }));
		await waitFor(() => expect(FakeStream.open).toHaveLength(1));
	});

	it.each([
		["off", "Seeing your team is turned off."],
		["noKey", "The key for seeing your team is missing."],
		["refused", "refused the key"],
		["connecting", "Connecting to your team…"],
	])("says why while listening is %s", async (listening, words) => {
		await openTeam("list", [], { listening });
		expect(screen.getByTestId("team-trouble")).toHaveTextContent(words);
		expect(screen.queryByTestId("team-note")).toBeNull();
	});
});
