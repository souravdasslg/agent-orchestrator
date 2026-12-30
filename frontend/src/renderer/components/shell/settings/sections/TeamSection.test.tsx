// Fork addition (Team). Connecting a team program in Settings, and letting go.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useTeamLink } from "../../../../lib/team/team-link";
import { TEAM_PROGRAM } from "../../../../test/team-fixtures";
import { connectTeam, disconnectTeam, nothingRunning, stubTeamProgram, TEAM_ADDRESS } from "../../../../test/team-program";
import { TeamSection } from "./TeamSection";

function openSection(answer?: () => unknown) {
	const fetchMock = stubTeamProgram(answer);
	render(
		<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
			<TeamSection />
		</QueryClientProvider>,
	);
	return fetchMock;
}

function connectTo(address: string) {
	fireEvent.change(screen.getByLabelText("Connect your team"), { target: { value: address } });
	fireEvent.click(screen.getByRole("button", { name: "Connect" }));
}

afterEach(() => {
	cleanup();
	disconnectTeam();
	window.localStorage.clear();
	vi.unstubAllGlobals();
});

describe("Settings > Team", () => {
	it("connects to the program at an address, remembers it, and shows its page", async () => {
		openSection();
		connectTo("localhost:47800");
		const frame = await screen.findByTestId("team-frame");
		expect(frame).toHaveAttribute("src", `${TEAM_ADDRESS}/ui/settings`);
		expect(screen.getByText("Connected to Night shift")).toBeInTheDocument();
		expect(JSON.parse(window.localStorage.getItem("ao.team") ?? "")).toEqual({ address: TEAM_ADDRESS, name: "Night shift", projectPages: true });
	});

	it("never asks another computer", () => {
		const fetchMock = openSection();
		for (const address of ["https://example.com", "http://192.168.0.2:47800", window.location.origin]) {
			connectTo(address);
			expect(screen.getByRole("alert")).toHaveTextContent("Use an address on this computer");
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([
		["nothing answers", nothingRunning, "Nothing answered there"],
		["something else answers", () => ({ hello: "world" }), "isn't a team program"],
		["the program points elsewhere", () => ({ ...TEAM_PROGRAM, events: "https://example.com/events" }), "isn't a team program"],
	])("says so when %s", async (_what, answer, words) => {
		openSection(answer);
		connectTo("47800");
		expect(await screen.findByRole("alert")).toHaveTextContent(words);
		expect(useTeamLink.getState().link).toBeNull();
	});

	it("can let go of a program that is closed, and says sharing is not stopped by it", async () => {
		connectTeam();
		openSection(nothingRunning);
		expect(await screen.findByTestId("team-program-closed")).toHaveTextContent("Night shift isn't running");
		fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
		expect(await screen.findByRole("dialog")).toHaveTextContent("what you share doesn't change");
		const buttons = screen.getAllByRole("button", { name: "Disconnect" });
		fireEvent.click(buttons[buttons.length - 1]);
		await waitFor(() => expect(useTeamLink.getState().link).toBeNull());
		expect(screen.getByLabelText("Connect your team")).toBeInTheDocument();
	});
});
