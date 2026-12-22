// Fork addition (Crew): tests for the crew member session header hook/view.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import type { WorkspaceSession } from "../../types/workspace";
import { CrewMemberHeader, useCrewMemberHeader } from "./CrewMemberHeader";

const hoisted = vi.hoisted(() => ({ navigate: vi.fn(), shellFlag: false }));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => hoisted.navigate,
}));
vi.mock("../../lib/crew/crew-flag", () => ({ crewEnabled: () => true }));
vi.mock("../../lib/shell/shell-flag", () => ({ shellEnabled: () => hoisted.shellFlag }));
vi.mock("../../hooks/useWorkspaceQuery", () => ({
	workspaceQueryOptions: {
		queryKey: ["workspaces"],
		queryFn: () =>
			Promise.resolve([
				{
					id: "notes",
					name: "Notes",
					sessions: [
						{
							id: "notes-seat-builder",
							title: "Builder",
							status: "working",
							activity: { state: "active" },
							prs: [],
						},
					],
				},
			]),
	},
}));

describe("CrewMemberHeader and useCrewMemberHeader", () => {
	beforeEach(() => {
		hoisted.navigate.mockClear();
		hoisted.shellFlag = false;
	});

	it("renders face (20px), Editing · job title, and Open the room chip for a crew member session", async () => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "running" });
		const [job] = await fake.listJobs("notes");
		const builderSeat = job.seats.find((s) => s.memberId === "builder")!;
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const wrapper = ({ children }: { children: ReactNode }) => (
			<QueryClientProvider client={qc}>
				<CrewClientContext.Provider value={fake}>{children}</CrewClientContext.Provider>
			</QueryClientProvider>
		);

		const session = {
			id: builderSeat.sessionId!,
			title: "Builder",
			status: "working",
			activity: { state: "active" },
			prs: [],
		} as unknown as WorkspaceSession;

		const { result } = renderHook(() => useCrewMemberHeader(session), { wrapper });
		await waitFor(() => expect(result.current).not.toBeNull());

		render(<>{result.current}</>, { wrapper });
		const header = document.querySelector("[data-crew-member-header]")!;
		expect(header).not.toBeNull();
		// Member's 20px face (size="sm" -> size-5).
		expect(header.querySelector("[data-crew-member-header-face] [data-crew-face]")).not.toBeNull();
		expect(header.textContent).toContain("Builder");
		expect(header.textContent).toContain("Editing");
		expect(header.textContent).toContain(job.title);

		const openRoomBtn = screen.getByRole("button", { name: /Open the room/i });
		fireEvent.click(openRoomBtn);
		expect(hoisted.navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew",
			params: { projectId: "notes" },
			search: { job: job.id },
		});
	});

	it("returns null for an ordinary non-crew session", async () => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "running" });
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const wrapper = ({ children }: { children: ReactNode }) => (
			<QueryClientProvider client={qc}>
				<CrewClientContext.Provider value={fake}>{children}</CrewClientContext.Provider>
			</QueryClientProvider>
		);

		const ordinary = { id: "ordinary-session-1", title: "Bump deps", prs: [] } as unknown as WorkspaceSession;
		const { result } = renderHook(() => useCrewMemberHeader(ordinary), { wrapper });
		await waitFor(() => expect(qc.isFetching()).toBe(0));
		expect(result.current).toBeNull();
	});

	it.each([
		["done", "Done"],
		["paused", "Paused"],
		["failed", "Failed"],
	] as const)("says and draws the %s state", (state, label) => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "empty" });
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		render(
			<QueryClientProvider client={qc}>
				<CrewClientContext.Provider value={fake}>
					<CrewMemberHeader
						job={{
							id: "job-1",
							projectId: "notes",
							title: "Export CSV",
							titleSource: "named",
							input: { text: "Export CSV", links: [] },
							phase: "running",
							seats: [{ memberId: "qa", sessionId: "s-qa", state: "done" }],
							tasks: [],
							branch: "crew/export-csv",
							latestSequence: 1,
							createdAt: "2026-12-10T08:00:00Z",
							updatedAt: "2026-12-10T08:00:00Z",
						}}
						member={{
							id: "qa",
							role: "member",
							name: "QA",
							look: "teal.listener",
							description: "Tests",
							instructions: "",
							callWhen: [],
							access: "writes",
						}}
						members={[]}
						state={state}
					/>
				</CrewClientContext.Provider>
			</QueryClientProvider>,
		);
		expect(document.querySelector("[data-crew-member-header]")?.textContent).toContain(`${label} · Export CSV`);
		expect(document.querySelector("[data-crew-member-header]")?.querySelectorAll("svg, [aria-hidden=true]").length).toBeGreaterThan(0);
	});

	it("labels the return button Open crew session when shell is enabled", () => {
		hoisted.shellFlag = true;
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "empty" });
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		render(
			<QueryClientProvider client={qc}>
				<CrewClientContext.Provider value={fake}>
					<CrewMemberHeader
						job={{
							id: "job-1",
							projectId: "notes",
							title: "Export CSV",
							titleSource: "named",
							input: { text: "Export CSV", links: [] },
							phase: "running",
							seats: [{ memberId: "qa", sessionId: "s-qa", state: "working" }],
							tasks: [],
							branch: "crew/export-csv",
							latestSequence: 1,
							createdAt: "2026-12-10T08:00:00Z",
							updatedAt: "2026-12-10T08:00:00Z",
						}}
						member={{
							id: "qa",
							role: "member",
							name: "QA",
							look: "teal.listener",
							description: "Tests",
							instructions: "",
							callWhen: [],
							access: "writes",
						}}
						members={[]}
						state="working"
					/>
				</CrewClientContext.Provider>
			</QueryClientProvider>,
		);
		expect(screen.getByRole("button", { name: /Open crew session/i })).toBeTruthy();
	});
});
