import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useCrewJobs } from "../../hooks/useCrew";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import { renderChat } from "../../test/render-chat";
import { CrewRoom } from "./CrewRoom";

const PROJECT = "notes";

function engine(scenario: "awaiting" | "running" = "awaiting") {
	return createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: scenario });
}

function Room() {
	const jobs = useCrewJobs(PROJECT);
	const job = jobs.data?.[0];
	return job ? <CrewRoom job={job} projectName="Notes" /> : null;
}

function renderRoom(fake: ReturnType<typeof engine>) {
	return renderChat(
		<CrewClientContext.Provider value={fake}>
			<Room />
		</CrewClientContext.Provider>,
	);
}

function seatRow(memberId: string): HTMLElement | null {
	return document.querySelector<HTMLElement>(`[data-crew-seat="${memberId}"]`);
}

function seatLine(memberId: string): string {
	return seatRow(memberId)?.textContent ?? "";
}

describe("a crew job's room", () => {
	it("shows the plan waiting for the user's yes, and only the click approves it", async () => {
		const fake = engine();
		renderRoom(fake);
		const dock = await screen.findByTestId("crew-plan-dock");
		expect(within(dock).getByText("Captain is waiting for your yes")).toBeTruthy();
		expect(document.querySelectorAll("[data-crew-task]")).toHaveLength(0);

		fireEvent.click(within(dock).getByRole("button", { name: "Approve plan" }));

		await waitFor(() => expect(screen.queryByTestId("crew-plan-dock")).toBeNull());
		expect(document.querySelector("[data-crew-approval]")?.textContent).toContain("You approved the plan");
		expect(document.querySelectorAll("[data-crew-task]")).toHaveLength(4);
		expect(document.querySelector("[data-crew-editing]")?.getAttribute("data-crew-seat")).toBe("designer");
	});

	it("sends a change to the Captain from the dock without approving", async () => {
		const fake = engine();
		renderRoom(fake);
		const dock = await screen.findByTestId("crew-plan-dock");
		fireEvent.click(within(dock).getByRole("button", { name: "Change plan" }));
		const field = within(dock).getByRole("textbox", { name: "What Captain should change" });
		fireEvent.change(field, { target: { value: "Also check the minimap" } });
		fireEvent.click(within(dock).getByRole("button", { name: "Send" }));

		await waitFor(async () => {
			const [job] = await fake.listJobs(PROJECT);
			const room = await fake.getRoom(job.id);
			expect(room.at(-1)).toMatchObject({ author: { kind: "user" }, text: "@Captain Also check the minimap" });
		});
		const [job] = await fake.listJobs(PROJECT);
		expect(job.phase).toBe("awaiting_approval");
		expect(screen.getByTestId("crew-plan-dock")).toBeTruthy();
	});

	it("moves Editing with the pen: Builder edits while QA waits its turn", async () => {
		const fake = engine("running");
		renderRoom(fake);
		await waitFor(() => expect(document.querySelector("[data-crew-editing]")?.getAttribute("data-crew-seat")).toBe("builder"));
		expect(seatLine("builder")).toContain("Editing · Adding the theme switch");
		expect(seatLine("qa")).toContain("Next, after Builder");
		// The Reviewer stays on standby until the Captain calls it: faded, and not counted on the job.
		expect(seatLine("reviewer")).toContain("Called at the end");
		expect(seatRow("reviewer")?.className).toContain("opacity-55");
		expect(screen.getByTestId("crew-panel").textContent).toContain("4 on this job");
		expect(document.querySelector('[data-crew-handoff="builder"]')?.textContent).toContain("Handed to");

		act(() => fake.step(1));

		await waitFor(() => expect(document.querySelector("[data-crew-editing]")?.getAttribute("data-crew-seat")).toBe("qa"), { timeout: 4_000 });
	});

	it("names each member above their message", async () => {
		renderRoom(engine("running"));
		await waitFor(() => expect(document.querySelectorAll("[data-crew-author]").length).toBeGreaterThan(3));
		const authors = Array.from(document.querySelectorAll<HTMLElement>("[data-crew-author]"), (line) => line.dataset.crewAuthor);
		expect(new Set(authors)).toEqual(new Set(["captain", "designer", "builder", "qa"]));
		expect(document.querySelector('[data-crew-author="captain"]')?.textContent).toContain("called in 3");
	});

	it("words structured seat.waiting reasons via i18n and surfaces adopted-daemon approval error", async () => {
		const fake = engine("awaiting");
		const client = {
			...fake,
			jobs: {
				...fake,
				listJobs: async (projectId: string) => {
					const list = await fake.listJobs(projectId);
					return list.map((job) => ({
						...job,
						seats: [
							{ memberId: "captain", state: "waiting" as const, waiting: { kind: "approval" as const } },
							{ memberId: "designer", state: "waiting" as const, waiting: { kind: "input" as const } },
							{ memberId: "builder", state: "idle" as const, waiting: { kind: "start" as const } },
							{ memberId: "qa", state: "idle" as const, waiting: { kind: "pen" as const, afterMemberId: "builder" } },
							{ memberId: "reviewer", state: "idle" as const, standby: true, waiting: { kind: "standby" as const } },
						],
					}));
				},
				approvePlan: async () => {
					throw Object.assign(new Error("forbidden"), { code: "CREW_APPROVAL_USER_ONLY" });
				},
			},
		};
		renderRoom(client);
		const dock = await screen.findByTestId("crew-plan-dock");
		expect(seatLine("captain")).toContain("Waiting for your yes");
		expect(seatLine("designer")).toContain("Needs your input");
		expect(seatLine("builder")).toContain("Starts after your yes");
		expect(seatLine("qa")).toContain("Next, after Builder");
		expect(seatLine("reviewer")).toContain("Called at the end");

		fireEvent.click(within(dock).getByRole("button", { name: "Approve plan" }));
		const alert = await within(dock).findByRole("alert");
		expect(alert.textContent).toContain("Restart the app’s daemon to approve plans.");
	});
});
