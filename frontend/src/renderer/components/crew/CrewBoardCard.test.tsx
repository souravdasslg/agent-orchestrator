import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createCrewFake } from "../../lib/crew/crew-fake";
import { CrewBoardCard } from "./CrewBoardCard";

const navigate = vi.fn();

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));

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
