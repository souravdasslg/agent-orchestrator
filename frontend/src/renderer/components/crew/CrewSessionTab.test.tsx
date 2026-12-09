// Fork addition (Crew): tests that member sessions expose the Crew inspector
// tab via GET /sessions/{sessionId}/crew-seat while non-crew sessions do not.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CrewClientContext, type CrewClient } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import { useSessionCrewView } from "./CrewSessionTab";

vi.mock("../../lib/crew/crew-flag", () => ({ crewEnabled: () => true }));

function Probe({ sessionId }: { sessionId?: string }) {
	const view = useSessionCrewView(sessionId);
	return <div data-testid="probe">{view ?? "none"}</div>;
}

describe("useSessionCrewView", () => {
	it("renders CrewPanel for a session belonging to a crew job and hides it for non-crew sessions", async () => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "running" });
		await fake.status(["mer"]);
		const [job] = await fake.listJobs("mer");
		expect(job).toBeDefined();
		const client: CrewClient = {
			...fake,
			jobs: {
				...fake,
				getSessionSeat: async (sessionId) => (sessionId === "mer-builder" ? { projectId: "mer", jobId: job.id, memberId: "builder" } : null),
			},
		};
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

		const { rerender } = render(
			<QueryClientProvider client={queryClient}>
				<CrewClientContext.Provider value={client}>
					<Probe sessionId="mer-builder" />
				</CrewClientContext.Provider>
			</QueryClientProvider>,
		);

		await waitFor(() => expect(screen.getByTestId("crew-panel")).toBeTruthy());

		rerender(
			<QueryClientProvider client={queryClient}>
				<CrewClientContext.Provider value={client}>
					<Probe sessionId="ordinary-session" />
				</CrewClientContext.Provider>
			</QueryClientProvider>,
		);

		await waitFor(() => expect(screen.getByTestId("probe").textContent).toBe("none"));
		fake.dispose();
	});
});
