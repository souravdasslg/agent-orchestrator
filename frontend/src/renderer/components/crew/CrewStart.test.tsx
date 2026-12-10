import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComposerMention } from "../../lib/cloud-mentions";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import type { ChatComposerHandle } from "../chat/ChatComposer";
import { useCrewStart, type CrewStart } from "./CrewStart";

const navigate = vi.fn();
let workspaces: Array<Record<string, unknown>> = [];

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../../hooks/useWorkspaceQuery", () => ({ workspaceQueryOptions: { queryKey: ["workspaces"], queryFn: () => Promise.resolve(workspaces) } }));
vi.mock("../../lib/crew/crew-flag", () => ({ crewEnabled: () => true }));

const PROJECT = "notes";
const FIGMA = "Dark mode for the editor. Design: https://www.figma.com/design/EXAMPLE/editor?node-id=4-21";

/** The start screen's slots, as NewChatPage fills them. */
function Slots({
	report,
	composerRef,
	expose,
}: {
	report?: boolean;
	composerRef: { current: ChatComposerHandle | null };
	expose: (start: CrewStart | null) => void;
}) {
	const start = useCrewStart({ projectId: PROJECT, report, composerRef });
	expose(start);
	if (!start?.chip) return <p data-testid="no-crew" />;
	return (
		<div>
			{start.heading ? <h1 data-testid="crew-start-heading">{start.heading}</h1> : null}
			{start.strip}
			{start.chip}
			{start.hint}
		</div>
	);
}

/** The preview's fake runs jobs; withoutJobs is an engine like the daemon's today. */
function renderStart(report?: boolean, withoutJobs = false) {
	const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "empty" });
	let current: CrewStart | null = null;
	let draftText = "";
	let lastDraftMentions: readonly ComposerMention[] | undefined;
	const composerRef: { current: ChatComposerHandle | null } = {
		current: {
			focus: vi.fn(),
			isEmpty: () => !draftText.trim(),
			setDraft: (text: string, mentions?: readonly ComposerMention[]) => {
				draftText = text;
				lastDraftMentions = mentions;
				current?.onInput(text);
			},
			takeDraft: () => undefined,
		},
	};
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	render(
		<QueryClientProvider client={client}>
			<CrewClientContext.Provider value={withoutJobs ? { ...fake, jobs: undefined } : fake}>
				<Slots report={report} composerRef={composerRef} expose={(start) => { current = start; }} />
			</CrewClientContext.Provider>
		</QueryClientProvider>,
	);
	return {
		fake,
		start: () => current,
		draftText: () => draftText,
		lastDraftMentions: () => lastDraftMentions,
	};
}

function type(start: () => CrewStart | null, text: string) {
	act(() => start()?.onInput(text));
}

describe("the start screen's Crew strip and @crew", () => {
	beforeEach(() => {
		navigate.mockClear();
		localStorage.removeItem("ao.crew.sendTo");
		workspaces = [{ id: PROJECT, name: "Notes", kind: "local" }];
	});

	it("renders the crew heading, strip, and hint; keeps Captain and PM always lit; tapping tags and untags members", async () => {
		const { draftText, lastDraftMentions } = renderStart();
		const chip = await screen.findByTestId("crew-start-chip");
		expect(chip.dataset.crewSendTo).toBe("crew");
		expect(screen.getByTestId("crew-start-heading").textContent).toBe("What should the crew build in Notes?");
		expect(screen.getByTestId("crew-start-hint").textContent).toContain("Tap a face or type @");

		// Captain and PM are always leads, never dimmed, and tapping does nothing.
		const captainTile = document.querySelector('[data-crew-strip-member="captain"]') as HTMLElement;
		const pmTile = document.querySelector('[data-crew-strip-member="pm"]') as HTMLElement;
		expect(captainTile.dataset.crewStripState).toBe("lead");
		expect(pmTile.dataset.crewStripState).toBe("lead");
		fireEvent.click(captainTile);
		expect(draftText()).toBe("");

		// QA starts dimmed; tapping adds @QA chip and lights the ring; tapping again removes it.
		const qaTile = document.querySelector('[data-crew-strip-member="qa"]') as HTMLElement;
		expect(qaTile.dataset.crewStripState).toBe("dim");
		fireEvent.click(qaTile);
		expect(draftText()).toBe("@QA ");
		expect(lastDraftMentions()).toEqual([{ kind: "person", id: "qa", name: "QA" }]);
		expect(qaTile.dataset.crewStripState).toBe("on");

		fireEvent.click(qaTile);
		expect(draftText()).toBe("");
		expect(qaTile.dataset.crewStripState).toBe("dim");

		// Add button opens the Crew page.
		fireEvent.click(document.querySelector('[data-crew-strip-add="true"]')!);
		expect(navigate).toHaveBeenCalledWith({ to: "/projects/$projectId/crew/manage", params: { projectId: PROJECT } });
	});

	it("lights rings on typed @mentions and callWhen hints, and lists crew first in @ suggestions with already in", async () => {
		const { start } = renderStart();
		await screen.findByTestId("crew-start-chip");

		// Hint match (Figma link) lights Designer.
		type(start, FIGMA);
		expect((document.querySelector('[data-crew-strip-member="designer"]') as HTMLElement).dataset.crewStripState).toBe("on");
		expect((document.querySelector('[data-crew-strip-member="qa"]') as HTMLElement).dataset.crewStripState).toBe("dim");

		// Typing @QA lights QA too.
		type(start, `${FIGMA} @QA`);
		expect((document.querySelector('[data-crew-strip-member="qa"]') as HTMLElement).dataset.crewStripState).toBe("on");

		// @ menu suggestions list Crew section with face look, description, and "already in" for joining members.
		const suggestions = start()?.mentions?.customSuggestions?.("") ?? [];
		expect(suggestions.length).toBe(6);
		expect(suggestions[0]).toMatchObject({ label: "Captain", section: "Crew", badge: "already in", crewLook: "violet.conductor" });
		expect(suggestions.find((s) => s.label === "Designer")?.badge).toBe("already in");
		expect(suggestions.find((s) => s.label === "QA")?.badge).toBe("already in");
		expect(suggestions.find((s) => s.label === "Reviewer")?.badge).toBeUndefined();
	});

	it("sends mentions to createJob and opens the room", async () => {
		const { fake, start } = renderStart();
		const createSpy = vi.spyOn(fake, "createJob");
		await screen.findByTestId("crew-start-chip");
		await act(async () => {
			await start()?.send?.(FIGMA, undefined, undefined, undefined, undefined, undefined, [{ kind: "person", id: "qa", name: "QA" }]);
		});
		expect(createSpy).toHaveBeenCalledWith(PROJECT, FIGMA, ["qa"]);
		const [job] = await fake.listJobs(PROJECT);
		expect(job.title).toBe("Dark mode for the editor");
		expect(job.seats.some((s) => s.memberId === "qa")).toBe(true);
		expect(navigate).toHaveBeenCalledWith({ to: "/projects/$projectId/crew", params: { projectId: PROJECT }, search: { job: job.id } });
	});

	it("has the composer hold files, which can't go to the crew yet", async () => {
		const { start } = renderStart();
		await screen.findByTestId("crew-start-chip");
		expect(start()?.attachmentsRefusal).toBe("Files can't go to the crew yet");
	});

	it("hides the crew strip, heading, hint, and @crew when One agent is picked, and remembers it", async () => {
		const { start } = renderStart();
		fireEvent.pointerDown(await screen.findByTestId("crew-start-chip"), { button: 0, ctrlKey: false });
		fireEvent.click(await screen.findByRole("menuitemradio", { name: /One agent/ }));
		await waitFor(() => expect(screen.getByTestId("crew-start-chip").dataset.crewSendTo).toBe("agent"));
		expect(start()?.send).toBeUndefined();
		expect(start()?.strip).toBeNull();
		expect(start()?.heading).toBeUndefined();
		expect(start()?.hint).toBeNull();
		expect(start()?.mentions).toBeUndefined();
		expect(start()?.attachmentsRefusal).toBeUndefined();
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
