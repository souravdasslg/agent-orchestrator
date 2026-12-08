// Fork addition (Crew). The plan card on the floor: the job and its steps as
// Your Yes lays them out, Approve plan only on your click, Change plan to the
// room.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CrewClientContext } from "../../../lib/crew/crew-client";
import { createCrewFake } from "../../../lib/crew/crew-fake";
import { PlanCard } from "./PlanCard";

const PROJECT = "notes";

async function renderCard() {
	const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "awaiting" });
	const [job] = await fake.listJobs(PROJECT);
	const members = await fake.listMembers(PROJECT);
	const approve = vi.spyOn(fake, "approvePlan");
	const onChange = vi.fn();
	const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	render(
		<QueryClientProvider client={queryClient}>
			<CrewClientContext.Provider value={fake}>
				<PlanCard job={job} members={members} box={{ left: 280, top: 438, width: 336 }} onChange={onChange} />
			</CrewClientContext.Provider>
		</QueryClientProvider>,
	);
	return { job, approve, onChange };
}

describe("the plan card on the floor", () => {
	it("lays out the job and its steps where the board puts the card", async () => {
		const { job } = await renderCard();
		const card = screen.getByRole("region", { name: `Plan for ${job.title}` });
		expect(card.style.left).toBe("280px");
		expect(card.style.top).toBe("438px");
		expect(card.style.width).toBe("336px");
		expect(within(card).getByText(job.title)).toBeTruthy();
		expect(within(card).getByText(`${job.plan!.steps.length} steps, one PR`)).toBeTruthy();
		expect(within(card).getAllByRole("listitem").map((item) => item.textContent)).toEqual(job.plan!.steps);
	});

	it("approves only on Approve plan, and opens the room on Change plan", async () => {
		const { job, approve, onChange } = await renderCard();
		expect(approve).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "Change plan" }));
		expect(onChange).toHaveBeenCalledOnce();
		expect(approve).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "Approve plan" }));
		await waitFor(() => expect(approve).toHaveBeenCalledWith(job.id));
	});
});
