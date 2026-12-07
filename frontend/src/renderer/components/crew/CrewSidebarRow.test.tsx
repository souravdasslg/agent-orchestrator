import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CrewProjectStatus } from "../../types/crew";
import { CrewSidebarRow } from "./CrewSidebarRow";

const navigate = vi.fn();
let pathname = "/projects/notes";

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => navigate,
	useRouterState: ({ select }: { select: (state: { location: { pathname: string } }) => unknown }) => select({ location: { pathname } }),
}));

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
