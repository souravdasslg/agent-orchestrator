import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import { useCrewStart, type CrewStart } from "./CrewStart";

const navigate = vi.fn();
let workspaces: Array<Record<string, unknown>> = [];

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../../hooks/useWorkspaceQuery", () => ({ workspaceQueryOptions: { queryKey: ["workspaces"], queryFn: () => Promise.resolve(workspaces) } }));
vi.mock("../../lib/crew/crew-flag", () => ({ crewEnabled: () => true }));

const PROJECT = "notes";
const FIGMA = "Dark mode for the editor. Design: https://www.figma.com/design/EXAMPLE/editor?node-id=4-21";

/** The start screen's slots, as NewChatPage fills them. */
function Slots({ report, expose }: { report?: boolean; expose: (start: CrewStart | null) => void }) {
	const start = useCrewStart({ projectId: PROJECT, report });
	expose(start);
	if (!start?.chip) return <p data-testid="no-crew" />;
	return (
		<div>
			{start.chip}
			{start.notice}
		</div>
	);
}

/** The preview's fake runs jobs; withoutJobs is an engine like the daemon's today. */
function renderStart(report?: boolean, withoutJobs = false) {
	const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "empty" });
	let current: CrewStart | null = null;
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	render(
		<QueryClientProvider client={client}>
			<CrewClientContext.Provider value={withoutJobs ? { ...fake, jobs: undefined } : fake}>
				<Slots report={report} expose={(start) => { current = start; }} />
			</CrewClientContext.Provider>
		</QueryClientProvider>,
	);
	return { fake, start: () => current };
}

function type(start: () => CrewStart | null, text: string) {
	act(() => start()?.onInput(text));
}

describe("the start screen's Crew chip", () => {
	beforeEach(() => {
		navigate.mockClear();
		localStorage.removeItem("ao.crew.sendTo");
		workspaces = [{ id: PROJECT, name: "Notes", kind: "local" }];
	});

	it("sends to the crew by default and names who a Figma link calls in", async () => {
		const { start } = renderStart();
		const chip = await screen.findByTestId("crew-start-chip");
		expect(chip.dataset.crewSendTo).toBe("crew");
		expect(chip.textContent).toBe("Crew");
		expect(screen.queryByTestId("crew-start-joining")).toBeNull();
		type(start, FIGMA);
		const joining = screen.getByTestId("crew-start-joining");
		expect(joining.textContent).toBe("JoiningDesigner, for the Figma link");
		expect(joining.dataset.crewReadonly).toBe("true");
		expect(joining.querySelectorAll("button")).toHaveLength(0);
		expect(joining.querySelectorAll("[data-crew-face]")).toHaveLength(2);
		type(start, "Rename the setting");
		expect(screen.getByTestId("crew-start-joining").textContent).toBe("JoiningCaptain, who picks the rest");
	});

	it("counts what was typed before the crew loaded", async () => {
		const { start } = renderStart();
		type(start, FIGMA);
		await screen.findByTestId("crew-start-chip");
		expect(screen.getByTestId("crew-start-joining").textContent).toBe("JoiningDesigner, for the Figma link");
	});

	it("starts a crew job and opens its room", async () => {
		const { fake, start } = renderStart();
		await screen.findByTestId("crew-start-chip");
		await act(async () => {
			await start()?.send?.(FIGMA);
		});
		const [job] = await fake.listJobs(PROJECT);
		expect(job.title).toBe("Dark mode for the editor");
		expect(navigate).toHaveBeenCalledWith({ to: "/projects/$projectId/crew", params: { projectId: PROJECT }, search: { job: job.id } });
	});

	it("has the composer hold files, which can't go to the crew yet", async () => {
		const { start } = renderStart();
		await screen.findByTestId("crew-start-chip");
		expect(start()?.attachmentsRefusal).toBe("Files can't go to the crew yet");
	});

	it("hands the send back to the page when One agent is picked, and remembers it", async () => {
		const { start } = renderStart();
		fireEvent.pointerDown(await screen.findByTestId("crew-start-chip"), { button: 0, ctrlKey: false });
		fireEvent.click(await screen.findByRole("menuitemradio", { name: /One agent/ }));
		await waitFor(() => expect(screen.getByTestId("crew-start-chip").dataset.crewSendTo).toBe("agent"));
		expect(start()?.send).toBeUndefined();
		expect(start()?.attachmentsRefusal).toBeUndefined();
		type(start, FIGMA);
		expect(screen.queryByTestId("crew-start-joining")).toBeNull();
		expect(localStorage.getItem("ao.crew.sendTo")).toBe("agent");
	});

	it("offers no chip and keeps the page's own send where the project can't have a crew", async () => {
		workspaces = [{ id: PROJECT, name: "Notes", kind: "local", shared: true }];
		const { start } = renderStart();
		expect(await screen.findByTestId("no-crew")).toBeTruthy();
		expect(start()?.send).toBeUndefined();
	});

	it("offers no chip where the crew's engine runs no jobs", async () => {
		const { start } = renderStart(false, true);
		expect(await screen.findByTestId("no-crew")).toBeTruthy();
		expect(start()?.send).toBeUndefined();
	});

	it("is absent on Report a problem", async () => {
		const { start } = renderStart(true);
		expect(await screen.findByTestId("no-crew")).toBeTruthy();
		expect(start()).toBeNull();
	});
});
