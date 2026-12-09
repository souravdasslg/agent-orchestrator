// Fork addition (Crew). The plan card on the floor: the job and its steps as
// Your Yes lays them out, Approve plan only on your click, Change plan to the
// room.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CrewClientContext } from "../../../lib/crew/crew-client";
import { createCrewFake } from "../../../lib/crew/crew-fake";
import art from "../../../lib/studio/floor-art.json";
import { PlanCard, planCardAt } from "./PlanCard";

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
				<PlanCard job={job} members={members} style={{ left: 280, top: 438, width: 336 }} onChange={onChange} />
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

	it("shows approval errors instead of swallowing them", async () => {
		const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "awaiting" });
		const [job] = await fake.listJobs(PROJECT);
		const members = await fake.listMembers(PROJECT);
		const err = Object.assign(new Error("forbidden"), { code: "CREW_APPROVAL_USER_ONLY" });
		vi.spyOn(fake, "approvePlan").mockRejectedValueOnce(err);
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		render(
			<QueryClientProvider client={queryClient}>
				<CrewClientContext.Provider value={fake}>
					<PlanCard job={job} members={members} style={{ left: 280, top: 438, width: 336 }} onChange={vi.fn()} />
				</CrewClientContext.Provider>
			</QueryClientProvider>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Approve plan" }));
		const alert = await screen.findByRole("alert");
		expect(alert.textContent).toMatch(/restart/i);
	});

	it("brings the plan card up as Your Yes does, at the board's place, and leaves it there at rest", () => {
		expect(art.yes.card).toMatchObject({ left: 280, top: 438, width: 336 });
		expect(planCardAt(undefined)).toEqual({ opacity: 1, transform: "none" });
		expect(planCardAt(-1 / art.yes.seconds).opacity).toBe(0);
		// From 5% after the arrival to 9% of the 11-s loop: up 16 px, and from 96%.
		expect(planCardAt((0.0499 * 11) / art.yes.seconds)).toEqual({ opacity: 0, transform: "translateY(16px) scale(0.96, 0.96)" });
		expect(planCardAt((0.0901 * 11) / art.yes.seconds)).toEqual({ opacity: 1, transform: "translateY(0px) scale(1, 1)" });
	});
});
