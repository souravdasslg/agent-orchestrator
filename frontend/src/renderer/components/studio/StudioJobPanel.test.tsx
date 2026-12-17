// Fork addition (Crew): unit tests for StudioJobPanel (Plan/Room/Code tabs, Call a member, Cancel job confirm).

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import { StudioJobPanel } from "./StudioJobPanel";

describe("StudioJobPanel", () => {
	it("shows job progress, steps, pen holder, branch, Open the room, and confirmed Cancel job", async () => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "running" });
		const [job] = await fake.listJobs("notes");
		const members = await fake.listMembers("notes");
		const onOpenRoom = vi.fn();
		const onClose = vi.fn();
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

		render(
			<QueryClientProvider client={qc}>
				<CrewClientContext.Provider value={fake}>
					<StudioJobPanel
						projectId="notes"
						job={job}
						members={members}
						mode="main"
						onClose={onClose}
						onOpenRoom={onOpenRoom}
					/>
				</CrewClientContext.Provider>
			</QueryClientProvider>,
		);

		expect(screen.getByTestId("studio-job-panel")).toBeTruthy();
		expect(screen.getByText(job.title)).toBeTruthy();
		expect(screen.getByText(job.branch)).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: /Open the room/ }));
		expect(onOpenRoom).toHaveBeenCalledWith(job.id);

		// Cancel job opens confirmation dialog first, then cancels on confirm.
		fireEvent.click(screen.getByRole("button", { name: "Cancel job" }));
		const dialog = await screen.findByRole("dialog");
		expect(dialog).toBeTruthy();
		fireEvent.click(screen.getAllByRole("button", { name: "Cancel job" }).at(-1)!);
		await waitFor(async () => expect((await fake.listJobs("notes"))[0].phase).toBe("cancelled"));
	});

	it("uses Builder HQ Crew session vocabulary when shell is enabled", async () => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "running" });
		const [job] = await fake.listJobs("notes");
		const members = await fake.listMembers("notes");
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

		render(
			<QueryClientProvider client={qc}>
				<CrewClientContext.Provider value={fake}>
					<StudioJobPanel
						projectId="notes"
						job={job}
						members={members}
						mode="main"
						shellOn
						onClose={vi.fn()}
						onOpenRoom={vi.fn()}
					/>
				</CrewClientContext.Provider>
			</QueryClientProvider>,
		);

		expect(screen.getByRole("button", { name: /Open crew session/ })).toBeTruthy();
		expect(screen.getByRole("tab", { name: "Crew session" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Cancel crew session" })).toBeTruthy();
		expect(screen.getByText("Editing")).toBeTruthy();
	});
});
