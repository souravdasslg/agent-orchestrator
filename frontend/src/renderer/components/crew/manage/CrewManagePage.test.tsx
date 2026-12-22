// Fork addition (Crew): unit tests for the Crew management page (Members table/dialog/remove/import,
// Rules 20,000 cap & Settings > Agents link, Files drag reorder & menu actions, Memory shared note menu
// & read-only PM records, Copy modal, and shell-off parity).

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { agentModelsQueryKey } from "../../../hooks/useAgentModelsQuery";
import { crewQueryRoot } from "../../../hooks/useCrew";
import { CrewClientContext } from "../../../lib/crew/crew-client";
import { createCrewFake } from "../../../lib/crew/crew-fake";
import {
	registerProjectSettingsNavigator,
	resetProjectSettingsNavForTests,
} from "../../../lib/shell/project-settings-nav";
import { useUiStore } from "../../../stores/ui-store";
import type { CrewMember } from "../../../types/crew";
import { TooltipProvider } from "../../ui/tooltip";
import { CrewManagePage } from "./CrewManagePage";

const state = vi.hoisted(() => ({ shellOn: false }));

vi.mock("../../../lib/shell/shell-flag", () => ({
	shellEnabled: () => state.shellOn,
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => vi.fn(),
	useRouter: () => ({
		history: { canGoBack: () => false, back: vi.fn() },
		navigate: vi.fn(),
		state: { location: { pathname: "/projects/ao-demo/crew/manage" } },
	}),
}));

vi.mock("../../../hooks/useWorkspaceQuery", () => ({
	useWorkspaceQuery: () => ({
		data: [
			{ id: "ao-demo", name: "ao-demo", kind: "local", path: "/Work/ao-demo", sessions: [] },
			{ id: "docs-site", name: "docs-site", kind: "local", path: "/Work/docs-site", sessions: [] },
		],
	}),
	useRemoteProjectQuery: () => ({ data: undefined }),
}));

vi.mock("../../../hooks/useProjectOrchestratorAction", () => ({
	useProjectOrchestratorAction: () => ({
		projectId: "ao-demo",
		isSpawning: false,
		isProjectRestarting: false,
		isProvisioning: false,
		spawnError: "",
		canCreateAsTui: false,
		openOrchestrator: vi.fn(),
		openNewTask: vi.fn(),
	}),
}));

function renderManagePage(options: { scenario?: "empty" | "running"; shellOn?: boolean } = {}) {
	state.shellOn = options.shellOn ?? false;
	const fake = createCrewFake({
		autoAdvanceMs: null,
		storage: null,
		initialScenario: options.scenario ?? "empty",
	});
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	render(
		<QueryClientProvider client={qc}>
			<TooltipProvider>
				<CrewClientContext.Provider value={fake}>
					<CrewManagePage projectId="ao-demo" projectName="ao-demo" />
				</CrewClientContext.Provider>
			</TooltipProvider>
		</QueryClientProvider>,
	);
	return { fake, qc };
}

afterEach(() => {
	cleanup();
	state.shellOn = false;
	resetProjectSettingsNavForTests();
	useUiStore.setState({ settingsModal: null, accountLogin: null });
});

describe("CrewManagePage", () => {
	it("offers the picked agent's own models, and only the efforts the model takes", async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		const { fake, qc } = renderManagePage();
		qc.setQueryDefaults(["agent-models"], { staleTime: Number.POSITIVE_INFINITY });
		qc.setQueryData([...agentModelsQueryKey("claude-code", ""), "catalog"], {
			models: [
				{ id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", isDefault: true, efforts: ["low", "high"] },
				{ id: "claude-haiku-5-5", label: "Claude Haiku 5.5", efforts: [] },
			],
		});
		await waitFor(() => expect(document.querySelector('[data-crew-member="designer"]')).not.toBeNull());
		const row = () => document.querySelector('[data-crew-member="designer"]') as HTMLElement;
		fireEvent.click(within(row()).getByRole("button", { name: "Edit" }));
		const pick = async (field: string, option: string) => {
			await user.click(screen.getByTestId(`crew-member-${field}-select`));
			await user.click(await screen.findByRole("option", { name: option }));
		};
		const efforts = async () => {
			await user.click(screen.getByTestId("crew-member-effort-select"));
			const names = (await screen.findAllByRole("option")).map((option) => option.textContent);
			await user.keyboard("{Escape}");
			return names;
		};

		await pick("agent", "Claude Code");
		expect(await efforts()).toEqual(["Project default", "Low", "High"]);
		await pick("effort", "High");
		await pick("model", "Haiku 5.5");
		expect(screen.getByTestId("crew-member-effort-select")).toBeDisabled();
		expect(screen.getByTestId("crew-member-effort-select")).toHaveTextContent("Project default");
		fireEvent.click(screen.getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByTestId("crew-member-drawer")).toBeNull());
		const saved = (await fake.listMembers("ao-demo")).find((member) => member.id === "designer");
		expect([saved?.harness, saved?.model, saved?.effort]).toEqual(["claude-code", "claude-haiku-5-5", undefined]);
		expect(within(row()).getByTestId("crew-member-config-designer")).toHaveTextContent("Haiku 5.5");
	});

	it("offers no effort for a model listed without any, and names an agent it does not know", async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		const { qc } = renderManagePage();
		qc.setQueryDefaults(["agent-models"], { staleTime: Number.POSITIVE_INFINITY });
		qc.setQueryData([...agentModelsQueryKey("claude-code", ""), "catalog"], { models: [{ id: "claude-haiku-5-5", label: "Claude Haiku 5.5", isDefault: true }] });
		await waitFor(() => expect(document.querySelector('[data-crew-member="designer"]')).not.toBeNull());
		const members = [...crewQueryRoot, "members", "ao-demo"];
		act(() => void qc.setQueryData<CrewMember[]>(members, (crew) => crew?.map((member) => (member.id === "designer" ? { ...member, harness: "retired-agent" } : member))));
		await waitFor(() => expect(screen.getByTestId("crew-member-config-designer").textContent).toContain("retired-agent"));
		const row = document.querySelector('[data-crew-member="designer"]') as HTMLElement;
		fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
		expect(screen.getByTestId("crew-member-agent-select").textContent).toContain("retired-agent");
		await user.click(screen.getByTestId("crew-member-agent-select"));
		await user.click(await screen.findByRole("option", { name: "Claude Code" }));
		expect(screen.getByTestId("crew-member-effort-select")).toBeDisabled();
	});

	it("lists members, edits a member in the dialog, removes with confirmation, and imports an agent file", async () => {
		const { fake } = renderManagePage({ shellOn: false });
		await waitFor(() => expect(screen.getAllByText(/Captain|Designer|Builder/).length).toBeGreaterThan(0));
		expect(screen.getByText("ao-demo crew")).toBeTruthy();

		// Captain has no remove button.
		const captainRow = document.querySelector('[data-crew-member="captain"]') as HTMLElement;
		expect(within(captainRow).queryByRole("button", { name: /Remove/ })).toBeNull();

		// Open Designer dialog and update instructions + model/effort config.
		const designerRow = document.querySelector('[data-crew-member="designer"]') as HTMLElement;
		expect(within(designerRow).getByTestId("crew-member-config-designer")).toHaveTextContent("Project default");
		fireEvent.click(within(designerRow).getByRole("button", { name: "Edit" }));
		const dialog = screen.getByTestId("crew-member-drawer");
		expect(dialog.getAttribute("data-slot")).toBe("dialog-content");
		expect(within(dialog).getByTestId("crew-member-agent-select")).toBeTruthy();
		expect(within(dialog).getByTestId("crew-member-effort-select")).toBeTruthy();
		// Without an agent there is nothing to pick a model or effort for.
		expect(within(dialog).getByTestId("crew-member-model-input")).toBeDisabled();
		expect(within(dialog).getByTestId("crew-member-effort-select")).toBeDisabled();
		const instr = within(dialog).getByLabelText("Instructions on this project");
		fireEvent.change(instr, { target: { value: "Use tokens only." } });
		fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByTestId("crew-member-drawer")).toBeNull());
		const updatedDesigner = (await fake.listMembers("ao-demo")).find((m) => m.id === "designer");
		expect(updatedDesigner?.instructions).toBe("Use tokens only.");

		// Add member opens dialog and creates a new member.
		fireEvent.click(screen.getByRole("button", { name: "Add member" }));
		const addDialog = screen.getByTestId("crew-member-drawer");
		fireEvent.change(within(addDialog).getByLabelText("Name"), { target: { value: "Security" } });
		fireEvent.change(within(addDialog).getByLabelText("What I do"), { target: { value: "Audits auth flows" } });
		fireEvent.click(within(addDialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByTestId("crew-member-drawer")).toBeNull());
		expect((await fake.listMembers("ao-demo")).some((m) => m.name === "Security")).toBe(true);

		// Remove newly added member goes through ConfirmDialog.
		const securityRow = document.querySelector('[data-crew-member="security"]') as HTMLElement;
		fireEvent.click(within(securityRow).getByRole("button", { name: "Remove Security" }));
		const confirmDialog = await screen.findByRole("dialog", { name: "Remove Security?" });
		fireEvent.click(within(confirmDialog).getByRole("button", { name: "Remove" }));
		await waitFor(() => expect(screen.queryByRole("dialog", { name: "Remove Security?" })).toBeNull());
		expect((await fake.listMembers("ao-demo")).some((m) => m.name === "Security")).toBe(false);

		// Open Import modal and import one agent file.
		fireEvent.click(screen.getByRole("button", { name: /Import/ }));
		const modal = await screen.findByTestId("crew-import-modal");
		expect(modal.getAttribute("data-slot")).toBe("dialog-content");
		const checkboxes = await within(modal).findAllByRole("checkbox");
		fireEvent.click(checkboxes[0]);
		fireEvent.click(within(modal).getByRole("button", { name: "Import 1" }));
		await waitFor(() => expect(screen.queryByTestId("crew-import-modal")).toBeNull());
		expect((await fake.listMembers("ao-demo")).length).toBe(7);
	});

	it("shows shell vocabulary, caps rules at 20,000 characters, links to Settings > Agents, and reorders Files on drag", async () => {
		const navigate = vi.fn();
		const unregister = registerProjectSettingsNavigator(navigate);
		try {
			const { fake } = renderManagePage({ scenario: "running", shellOn: true });
			await waitFor(() => expect(screen.getAllByText(/Captain|Designer|Builder/).length).toBeGreaterThan(0));

			// Sub-tabs use Builder HQ vocabulary ("Files", not "Context").
			expect(screen.getByTestId("crew-manage-tab-members")).toHaveTextContent("Members");
			expect(screen.getByTestId("crew-manage-tab-rules")).toHaveTextContent("Rules");
			expect(screen.getByTestId("crew-manage-tab-context")).toHaveTextContent("Files");
			expect(screen.getByTestId("crew-manage-tab-memory")).toHaveTextContent("Memory");
			expect(screen.getByTestId("crew-manage-meta")).toHaveTextContent("6 members · on 1 crew session this week");
			expect(screen.getByRole("button", { name: "Import agents" })).toBeTruthy();
			expect(screen.getByText("Called in by")).toBeTruthy();
			expect(screen.getByText("Every session")).toBeTruthy();

			// Rules tab: stops at 20,000 characters and opens Settings > Agents.
			fireEvent.click(screen.getByTestId("crew-manage-tab-rules"));
			const textarea = (await screen.findByRole("textbox", { name: "Rules" })) as HTMLTextAreaElement;
			const overLimit = "a".repeat(20_050);
			fireEvent.change(textarea, { target: { value: overLimit } });
			expect(textarea.value.length).toBe(20_000);
			expect(screen.getByTestId("crew-rules-count")).toHaveTextContent("20,000 / 20,000");
			expect(screen.getByTestId("crew-rules-count").getAttribute("data-at-limit")).toBe("true");

			fireEvent.change(textarea, { target: { value: "Always write unit tests." } });
			fireEvent.click(screen.getByRole("button", { name: "Save rules" }));
			await waitFor(async () =>
				expect((await fake.profile.getProfile("ao-demo")).instructions).toBe("Always write unit tests."),
			);

			fireEvent.click(screen.getByTestId("crew-rules-open-settings-agents"));
			expect(navigate).toHaveBeenCalledWith({
				to: "/projects/$projectId/settings",
				params: { projectId: "ao-demo" },
			});

			// Files tab: shows count limit, adds a link, and preserves order after drag-and-drop.
			fireEvent.click(screen.getByTestId("crew-manage-tab-context"));
			expect(screen.getByTestId("crew-files-count")).toHaveTextContent("4 of 24");

			const beforeIds = Array.from(document.querySelectorAll("[data-crew-context-item]")).map((el) =>
				el.getAttribute("data-crew-context-item"),
			);
			expect(beforeIds.length).toBe(4);
			const firstItem = document.querySelector(`[data-crew-context-item="${beforeIds[0]}"]`) as HTMLElement;
			const thirdItem = document.querySelector(`[data-crew-context-item="${beforeIds[2]}"]`) as HTMLElement;
			fireEvent.dragStart(firstItem);
			fireEvent.dragOver(thirdItem);
			fireEvent.drop(thirdItem);
			await waitFor(async () => {
				const saved = (await fake.profile.getProfile("ao-demo")).context.map((c) => c.id);
				expect(saved[2]).toBe(beforeIds[0]);
			});

			fireEvent.click(screen.getByRole("button", { name: "Add link" }));
			fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Design spec" } });
			fireEvent.change(screen.getByLabelText("URL"), { target: { value: "https://figma.com/design/ABC/spec" } });
			fireEvent.click(screen.getByRole("button", { name: "Save" }));
			await waitFor(async () =>
				expect((await fake.profile.getProfile("ao-demo")).context.some((c) => c.title === "Design spec")).toBe(true),
			);
		} finally {
			unregister();
		}
	});

	it("renders Memory note menu with Unpin, Edit, Archive, Delete, read-only PM records, and Copy modal", async () => {
		const user = userEvent.setup();
		const { fake } = renderManagePage({ shellOn: true });
		await fake.profile.saveProfile("docs-site", { instructions: "Docs house rules", context: [] });

		// Memory tab
		fireEvent.click(screen.getByTestId("crew-manage-tab-memory"));
		const firstNote = await screen.findByText(/Checkout tests are flaky/);
		expect(firstNote).toBeTruthy();

		// Open the shared menu on the first pinned note and verify all 4 items.
		const noteActionsButton = screen.getByRole("button", { name: "Actions for M-4" });
		await user.click(noteActionsButton);
		expect(await screen.findByRole("menuitem", { name: "Unpin" })).toBeTruthy();
		expect(screen.getByRole("menuitem", { name: "Edit" })).toBeTruthy();
		expect(screen.getByRole("menuitem", { name: "Archive" })).toBeTruthy();
		expect(screen.getByRole("menuitem", { name: "Delete" })).toBeTruthy();
		await user.keyboard("{Escape}");

		// Add a note.
		fireEvent.click(screen.getByRole("button", { name: "Add note" }));
		fireEvent.change(screen.getByPlaceholderText("What should the crew remember?"), {
			target: { value: "Run tests offline" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.getByText("Run tests offline")).toBeTruthy());

		// PM records are read-only with Builder HQ status wording and no edit/delete buttons or dates.
		const recordsPanel = screen.getByTestId("crew-pm-records");
		expect(within(recordsPanel).getByText("Decided by you")).toBeTruthy();
		expect(within(recordsPanel).getByText("Decided by the crew")).toBeTruthy();
		expect(within(recordsPanel).queryAllByRole("button")).toHaveLength(0);

		// Copy modal uses DialogContent and copies rules from docs-site.
		fireEvent.click(screen.getByTestId("crew-copy-trigger"));
		const copyModal = screen.getByTestId("crew-copy-modal");
		expect(copyModal.getAttribute("data-slot")).toBe("dialog-content");
		fireEvent.click(within(copyModal).getByRole("button", { name: "Copy crew" }));
		await waitFor(() => expect(screen.queryByTestId("crew-copy-modal")).toBeNull());
		expect((await fake.profile.getProfile("ao-demo")).instructions).toBe("Docs house rules");
	});
});
