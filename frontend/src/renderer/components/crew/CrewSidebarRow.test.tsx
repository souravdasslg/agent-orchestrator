import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type CrewClient, CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import type { CrewProjectStatus } from "../../types/crew";
import type { WorkspaceSummary } from "../../types/workspace";
import { CrewSidebarRow, useCrewSidebarRow } from "./CrewSidebarRow";

const navigate = vi.fn();
let pathname = "/projects/notes";

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => navigate,
	useRouterState: ({ select }: { select: (state: { location: { pathname: string } }) => unknown }) => select({ location: { pathname } }),
}));
vi.mock("../../lib/crew/crew-flag", () => ({ crewEnabled: () => true }));

const members = [
	{ memberId: "captain", look: "violet.conductor", name: "Captain" },
	{ memberId: "designer", look: "pink.arranger", name: "Designer" },
	{ memberId: "builder", look: "orange.drummer", name: "Builder" },
];

function status(overrides: Partial<CrewProjectStatus> = {}): CrewProjectStatus {
	return { projectId: "notes", working: 0, waitingForYou: false, openJobs: 1, members, ...overrides };
}

describe("the Crew line in the sidebar", () => {
	beforeEach(() => {
		navigate.mockClear();
		pathname = "/projects/notes";
	});

	it("says the crew is waiting for the user while a plan waits for a yes", () => {
		render(<CrewSidebarRow projectId="notes" projectName="Notes" status={status({ waitingForYou: true })} tree />);
		expect(screen.getByRole("button", { name: "Open the crew for Notes" }).textContent).toContain("Waiting for you");
		expect(document.querySelectorAll("[data-crew-face]")).toHaveLength(3);
	});

	it("says how many members are at work", () => {
		render(<CrewSidebarRow projectId="notes" projectName="Notes" status={status({ working: 2 })} tree />);
		expect(screen.getByRole("button").textContent).toContain("2 busy");
	});

	it("opens the room, and marks itself while the room is open", () => {
		const { rerender } = render(<CrewSidebarRow projectId="notes" projectName="Notes" status={status()} tree />);
		const row = screen.getByRole("button", { name: "Open the crew for Notes" });
		expect(row.getAttribute("aria-current")).toBeNull();
		fireEvent.click(row);
		expect(navigate).toHaveBeenCalledWith({ to: "/projects/$projectId/crew", params: { projectId: "notes" } });

		pathname = "/projects/notes/crew";
		rerender(<CrewSidebarRow projectId="notes" projectName="Notes" status={status()} tree />);
		expect(screen.getByRole("button", { name: "Open the crew for Notes" }).getAttribute("aria-current")).toBe("page");
	});
});

describe("the sidebar's crew hook", () => {
	function rowFor(client: CrewClient) {
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const wrapper = ({ children }: { children: ReactNode }) => (
			<QueryClientProvider client={queryClient}>
				<CrewClientContext.Provider value={client}>{children}</CrewClientContext.Provider>
			</QueryClientProvider>
		);
		return renderHook(() => useCrewSidebarRow({ id: "notes", name: "Notes" } as WorkspaceSummary, true), { wrapper });
	}

	it("draws the line while a job is open", async () => {
		const { result } = rowFor(createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "awaiting" }));
		await waitFor(() => expect(result.current).not.toBeNull());
	});

	it("asks nothing of an engine that runs no jobs, as the daemon today", async () => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "awaiting" });
		const status = vi.spyOn(fake, "status");
		const { result } = rowFor({ ...fake, jobs: undefined });
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(result.current).toBeNull();
		expect(status).not.toHaveBeenCalled();
	});
});
