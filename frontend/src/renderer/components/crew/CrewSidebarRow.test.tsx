// Fork addition (Crew): tests for useCrewSidebarRow and useWithoutCrewSeats
// in the upstream sidebar (shell off).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type CrewClient, CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { useCrewSidebarRow, useWithoutCrewSeats } from "./CrewSidebarRow";

const navigate = vi.fn();
let pathname = "/projects/notes";

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => navigate,
	useRouterState: ({ select }: { select: (state: { location: { pathname: string; search: Record<string, string>; searchStr: string } }) => unknown }) =>
		select({ location: { pathname, search: {}, searchStr: "" } }),
}));
vi.mock("../../lib/crew/crew-flag", () => ({ crewEnabled: () => true }));

function makeWrapper(client: CrewClient) {
	const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={queryClient}>
			<CrewClientContext.Provider value={client}>{children}</CrewClientContext.Provider>
		</QueryClientProvider>
	);
}

describe("upstream sidebar crew hooks", () => {
	beforeEach(() => {
		navigate.mockClear();
		pathname = "/projects/notes";
	});

	it("renders expandable CrewJobRows (not the old single Crew row) when jobs exist, and null when none exist", async () => {
		const fakeWithJobs = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "awaiting" });
		const ws = { id: "notes", name: "Notes", sessions: [] } as unknown as WorkspaceSummary;
		const { result } = renderHook(() => useCrewSidebarRow(ws, true), { wrapper: makeWrapper(fakeWithJobs) });
		await waitFor(() => expect(result.current).not.toBeNull());

		const rendered = render(result.current, { wrapper: makeWrapper(fakeWithJobs) });
		expect(rendered.container.querySelector("[data-crew-job-row]")).not.toBeNull();
		expect(rendered.container.querySelector("[data-crew-sidebar-row]")).toBeNull();
		expect(screen.queryByRole("button", { name: "Open the crew for Notes" })).toBeNull();

		const emptyFake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "empty" });
		const emptyHook = renderHook(() => useCrewSidebarRow(ws, true), { wrapper: makeWrapper(emptyFake) });
		await new Promise((r) => setTimeout(r, 20));
		expect(emptyHook.result.current).toBeNull();
	});

	it("asks nothing of an engine that runs no jobs", async () => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "awaiting" });
		const listJobs = vi.spyOn(fake, "listJobs");
		const ws = { id: "notes", name: "Notes", sessions: [] } as unknown as WorkspaceSummary;
		const { result } = renderHook(() => useCrewSidebarRow(ws, true), { wrapper: makeWrapper({ ...fake, jobs: undefined }) });
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(result.current).toBeNull();
		expect(listJobs).not.toHaveBeenCalled();
	});

	it("filters crew seat sessions out of upstream's visibleSessions list", async () => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "running" });
		const [job] = await fake.listJobs("notes");
		const seatId = job.seats.find((s) => s.sessionId)?.sessionId ?? "notes-seat-captain";
		const sessions = [
			{ id: seatId, title: "Captain" },
			{ id: "ordinary-1", title: "Ordinary session" },
		] as unknown as WorkspaceSession[];
		const ws = { id: "notes", name: "Notes", sessions } as WorkspaceSummary;

		const { result } = renderHook(() => useWithoutCrewSeats(ws, sessions), { wrapper: makeWrapper(fake) });
		await waitFor(() => expect(result.current.map((s) => s.id)).toEqual(["ordinary-1"]));
	});
});
