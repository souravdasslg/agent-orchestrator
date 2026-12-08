import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { type CrewClient, CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import type { WorkspaceSummary } from "../../types/workspace";
import { CrewBoardCard, useCrewBoardCards } from "./CrewBoardCard";

const navigate = vi.fn();

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../../lib/crew/crew-flag", () => ({ crewEnabled: () => true }));

const PROJECT = "notes";

async function sample(scenario: "awaiting" | "running") {
	const engine = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: scenario });
	const [job] = await engine.listJobs(PROJECT);
	return { job, members: await engine.listMembers(PROJECT) };
}

function card(): HTMLElement {
	return screen.getByTestId("board-session-card");
}

describe("a crew job's board card", () => {
	it("takes the board's needs-you tint while the plan waits for a yes", async () => {
		const { job, members } = await sample("awaiting");
		render(<CrewBoardCard job={job} members={members} />);
		expect(card().className).toContain("border-status-needs-you");
		expect(screen.getByTestId("session-status").textContent).toBe("Plan waiting for your yes");
		expect(card().textContent).toContain("crew/dark-mode");
		expect(card().querySelectorAll("[data-crew-face]").length).toBeGreaterThan(0);
	});

	it("names the member editing while the crew works", async () => {
		const { job, members } = await sample("running");
		render(<CrewBoardCard job={job} members={members} />);
		expect(card().className).not.toContain("border-status-needs-you");
		expect(screen.getByTestId("session-status").textContent).toBe("Builder editing");
	});

	it("opens the job's room", async () => {
		const { job, members } = await sample("awaiting");
		render(<CrewBoardCard job={job} members={members} />);
		fireEvent.click(screen.getByRole("button", { name: /Dark mode for the editor/ }));
		expect(navigate).toHaveBeenCalledWith({ to: "/projects/$projectId/crew", params: { projectId: PROJECT }, search: { job: job.id } });
	});
});

describe("the board's crew hook", () => {
	function cardsFor(client: CrewClient) {
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const wrapper = ({ children }: { children: ReactNode }) => (
			<QueryClientProvider client={queryClient}>
				<CrewClientContext.Provider value={client}>{children}</CrewClientContext.Provider>
			</QueryClientProvider>
		);
		return renderHook(() => useCrewBoardCards(PROJECT, undefined, { id: PROJECT, name: "Notes" } as WorkspaceSummary), { wrapper });
	}

	it("adds a card per open job", async () => {
		const { result } = cardsFor(createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "awaiting" }));
		await waitFor(() => expect(result.current.sessions).toHaveLength(1));
	});

	it("reads nothing from an engine that runs no jobs, as the daemon today", async () => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "awaiting" });
		const reads = [vi.spyOn(fake, "listJobs"), vi.spyOn(fake, "listMembers")];
		const { result } = cardsFor({ ...fake, jobs: undefined });
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(result.current.sessions).toEqual([]);
		for (const read of reads) expect(read).not.toHaveBeenCalled();
	});
});
