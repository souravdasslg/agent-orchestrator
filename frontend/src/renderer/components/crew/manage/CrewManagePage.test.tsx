// Fork addition (Crew): unit tests for the Crew management page (Members drawer/import,
// Rules save, Context add/reorder, Memory pin/add/archive + PM records, Copy modal).

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CrewClientContext } from "../../../lib/crew/crew-client";
import { createCrewFake } from "../../../lib/crew/crew-fake";
import { CrewManagePage } from "./CrewManagePage";

vi.mock("../../../hooks/useWorkspaceQuery", () => ({
	useWorkspaceQuery: () => ({
		data: [
			{ id: "ao-demo", name: "ao-demo", kind: "local", path: "/Work/ao-demo", sessions: [] },
			{ id: "docs-site", name: "docs-site", kind: "local", path: "/Work/docs-site", sessions: [] },
		],
	}),
}));

function renderManagePage(scenario: "empty" | "running" = "empty") {
	const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: scenario });
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	render(
		<QueryClientProvider client={qc}>
			<CrewClientContext.Provider value={fake}>
				<CrewManagePage projectId="ao-demo" projectName="ao-demo" />
			</CrewClientContext.Provider>
		</QueryClientProvider>,
	);
	return { fake };
}

describe("CrewManagePage", () => {
	it("lists members, edits a member in the drawer, and imports an agent file", async () => {
		const { fake } = renderManagePage();
		await waitFor(() => expect(screen.getAllByText(/Captain|Designer|Builder/).length).toBeGreaterThan(0));
		expect(screen.getByText("ao-demo crew")).toBeTruthy();

		// Captain has no remove button.
		const captainRow = document.querySelector('[data-crew-member="captain"]') as HTMLElement;
		expect(within(captainRow).queryByRole("button", { name: /Remove/ })).toBeNull();

		// Open Designer drawer and update instructions.
		const designerRow = document.querySelector('[data-crew-member="designer"]') as HTMLElement;
		fireEvent.click(within(designerRow).getByRole("button", { name: "Edit" }));
		const drawer = screen.getByTestId("crew-member-drawer");
		const instr = within(drawer).getByLabelText("Instructions on this project");
		fireEvent.change(instr, { target: { value: "Use tokens only." } });
		fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByTestId("crew-member-drawer")).toBeNull());
		expect((await fake.listMembers("ao-demo")).find((m) => m.id === "designer")?.instructions).toBe("Use tokens only.");

		// Open Import modal and import one agent file.
		fireEvent.click(screen.getByRole("button", { name: /Import/ }));
		const modal = await screen.findByTestId("crew-import-modal");
		const checkboxes = await within(modal).findAllByRole("checkbox");
		fireEvent.click(checkboxes[0]);
		fireEvent.click(within(modal).getByRole("button", { name: "Import 1" }));
		await waitFor(() => expect(screen.queryByTestId("crew-import-modal")).toBeNull());
		expect((await fake.listMembers("ao-demo")).length).toBe(7);
	});

	it("edits and saves crew rules, adds pinned context, manages memory notes, and copies from another project", async () => {
		const { fake } = renderManagePage();
		await fake.profile.saveProfile("docs-site", { instructions: "Docs house rules", context: [] });

		// Rules tab
		fireEvent.click(screen.getByTestId("crew-manage-tab-rules"));
		const textarea = await screen.findByRole("textbox", { name: "Rules" });
		fireEvent.change(textarea, { target: { value: "Always write unit tests." } });
		fireEvent.click(screen.getByRole("button", { name: "Save rules" }));
		await waitFor(async () => expect((await fake.profile.getProfile("ao-demo")).instructions).toBe("Always write unit tests."));

		// Context tab: add a link
		fireEvent.click(screen.getByTestId("crew-manage-tab-context"));
		fireEvent.click(screen.getByRole("button", { name: "Add link" }));
		fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Design spec" } });
		fireEvent.change(screen.getByLabelText("URL"), { target: { value: "https://figma.com/design/ABC/spec" } });
		fireEvent.click(screen.getByRole("button", { name: "Save" }));
		await waitFor(async () => expect((await fake.profile.getProfile("ao-demo")).context.some((c) => c.title === "Design spec")).toBe(true));

		// Memory tab: add a note and check PM records
		fireEvent.click(screen.getByTestId("crew-manage-tab-memory"));
		fireEvent.click(screen.getByRole("button", { name: "Add note" }));
		fireEvent.change(screen.getByPlaceholderText("What should the crew remember?"), { target: { value: "Run tests offline" } });
		fireEvent.click(screen.getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.getByText("Run tests offline")).toBeTruthy());
		expect(screen.getByText("From the PM's records")).toBeTruthy();

		// Copy modal: copy rules from docs-site
		fireEvent.click(screen.getByRole("button", { name: /Copy from another project/ }));
		const copyModal = screen.getByTestId("crew-copy-modal");
		fireEvent.click(within(copyModal).getByRole("button", { name: "Copy crew" }));
		await waitFor(() => expect(screen.queryByTestId("crew-copy-modal")).toBeNull());
		expect((await fake.profile.getProfile("ao-demo")).instructions).toBe("Docs house rules");
	});
});
