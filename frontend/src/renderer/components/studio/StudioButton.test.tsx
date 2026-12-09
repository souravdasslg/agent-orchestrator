// Fork addition (Crew). The board's Studio button: there only where crew jobs
// show, it opens Studio; while the floor is in its own window it says so,
// pressed, and brings that window forward.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AoStudioBridge, StudioWindowState } from "../../../shared/studio-window";
import { type CrewClient, CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import type { WorkspaceSummary } from "../../types/workspace";
import { TooltipProvider } from "../ui/tooltip";
import { useStudioButton } from "./StudioButton";

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../../lib/crew/crew-flag", () => ({ crewEnabled: () => true }));
vi.mock("../../hooks/useWorkspaceQuery", () => ({
	workspaceQueryOptions: { queryKey: ["workspaces"], queryFn: async () => [{ id: "notes", name: "Notes" }] },
}));

const PROJECT = "notes";
const WORKSPACE = { id: PROJECT, name: "Notes" } as WorkspaceSummary;

function Board({ hostId, workspace = WORKSPACE }: { hostId?: string; workspace?: WorkspaceSummary }) {
	return <>{useStudioButton(PROJECT, hostId, workspace)}</>;
}

function renderBoard(client: CrewClient, board: ReactNode = <Board />) {
	const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	render(
		<QueryClientProvider client={queryClient}>
			<CrewClientContext.Provider value={client}>
				<TooltipProvider>{board}</TooltipProvider>
			</CrewClientContext.Provider>
		</QueryClientProvider>,
	);
}

function fake() {
	return createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "running" });
}

function popped(state: StudioWindowState) {
	const bridge = {
		popOut: vi.fn(async () => undefined),
		dockBack: vi.fn(async () => undefined),
		focus: vi.fn(async () => undefined),
		setKeepOnTop: vi.fn(async () => undefined),
		state: vi.fn(async () => state),
		onChange: vi.fn(() => () => undefined),
		onDockedBack: vi.fn(() => () => undefined),
		openRoom: vi.fn(async () => undefined),
		onShowRoom: vi.fn(() => () => undefined),
		openSession: vi.fn(async () => undefined),
		onShowSession: vi.fn(() => () => undefined),
	} satisfies AoStudioBridge;
	window.aoStudio = bridge;
	return bridge;
}

afterEach(() => {
	delete window.aoStudio;
	navigate.mockReset();
});

describe("the board's Studio button", () => {
	it("opens the project's Studio", async () => {
		renderBoard(fake());
		fireEvent.click(await screen.findByRole("button", { name: "Studio" }));
		expect(navigate).toHaveBeenCalledWith({ to: "/projects/$projectId/studio", params: { projectId: PROJECT } });
	});

	it("is not there where the engine runs no jobs, or for a project on another computer", async () => {
		renderBoard({ ...fake(), jobs: undefined });
		renderBoard(fake(), <Board hostId="laptop" />);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(screen.queryByTestId("studio-button")).toBeNull();
	});

	it("reads In its own window, pressed, while the floor is popped out, and brings that window forward", async () => {
		const bridge = popped({ projectId: PROJECT, keepOnTop: false });
		renderBoard(fake());
		const button = await screen.findByRole("button", { name: "In its own window" });
		expect(button.getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(button);
		expect(bridge.focus).toHaveBeenCalledOnce();
		expect(navigate).not.toHaveBeenCalled();
	});

	it("stays plain while another project's floor is popped out", async () => {
		popped({ projectId: "site", keepOnTop: false });
		renderBoard(fake());
		await waitFor(() => expect(screen.getByRole("button", { name: "Studio" }).getAttribute("aria-pressed")).toBeNull());
	});
});
