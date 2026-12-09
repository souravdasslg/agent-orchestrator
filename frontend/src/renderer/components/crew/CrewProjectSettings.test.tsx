import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import { CrewProjectSettings } from "./CrewProjectSettings";

const mockNavigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mockNavigate,
}));

const PROJECT = "notes";

function renderSettings() {
	mockNavigate.mockReset();
	const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "empty" });
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	render(
		<QueryClientProvider client={client}>
			<CrewClientContext.Provider value={fake}>
				<CrewProjectSettings projectId={PROJECT} onSaveState={vi.fn()} />
			</CrewClientContext.Provider>
		</QueryClientProvider>,
	);
	return { fake };
}

describe("the Crew summary in project settings", () => {
	it("shows member count, profile/memory summary, and opens the Crew page", async () => {
		renderSettings();
		expect(await screen.findByText("6 members")).toBeTruthy();
		expect(screen.getByText(/Rules set/)).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Open crew page" }));
		expect(mockNavigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew/manage",
			params: { projectId: PROJECT },
		});
	});
});
