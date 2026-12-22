import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComposerMention } from "../../lib/cloud-mentions";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import { STANDALONE_WORKSPACE_ID } from "../../types/workspace";
import type { ChatComposerHandle } from "../chat/ChatComposer";
import { CrewWhoWorksSwitch, useCrewStart, withCrewChip, type CrewStart } from "./CrewStart";
import { NewSessionHeader } from "./NewSessionHeader";

const hoisted = vi.hoisted(() => ({
	navigate: vi.fn(),
	routerBack: vi.fn(),
	routerNavigate: vi.fn(),
	canGoBack: false,
	shellFlag: false,
	workspaces: [] as Array<Record<string, unknown>>,
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => hoisted.navigate,
	useRouter: () => ({
		history: { canGoBack: () => hoisted.canGoBack, back: hoisted.routerBack },
		navigate: hoisted.routerNavigate,
		state: { location: { pathname: "/new" } },
	}),
}));
vi.mock("../../hooks/useWorkspaceQuery", () => ({
	workspaceQueryOptions: { queryKey: ["workspaces"], queryFn: () => Promise.resolve(hoisted.workspaces) },
	useWorkspaceQuery: () => ({ data: hoisted.workspaces }),
	useRemoteWorkspaces: () => ({ data: [] }),
}));
vi.mock("../../lib/crew/crew-flag", () => ({ crewEnabled: () => true }));
vi.mock("../../lib/shell/shell-flag", () => ({ shellEnabled: () => hoisted.shellFlag }));

const PROJECT = "notes";
const FIGMA = "Dark mode for the editor. Design: https://www.figma.com/design/EXAMPLE/editor?node-id=4-21";

/** The start screen's slots, as NewChatPage fills them. */
function Slots({
	projectId = PROJECT,
	report,
	composerRef,
	expose,
}: {
	projectId?: string;
	report?: boolean;
	composerRef: { current: ChatComposerHandle | null };
	expose: (start: CrewStart | null) => void;
}) {
	const start = useCrewStart({ projectId, report, composerRef });
	expose(start);
	if (!start?.chip && !start?.notice) return <p data-testid="no-crew" />;
	return (
		<div>
			{start.heading ? <h1 data-testid="crew-start-heading">{start.heading}</h1> : null}
			{start.strip}
			{withCrewChip(start, <span data-testid="single-agent-picker">Picker</span>)}
			{start.notice}
			{start.hint}
		</div>
	);
}

/** The preview's fake runs jobs; withoutJobs is an engine like the daemon's today. */
function renderStart(report?: boolean, withoutJobs = false, projectId = PROJECT) {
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
				<Slots projectId={projectId} report={report} composerRef={composerRef} expose={(start) => { current = start; }} />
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
		hoisted.navigate.mockClear();
		hoisted.routerBack.mockClear();
		hoisted.routerNavigate.mockClear();
		hoisted.canGoBack = false;
		hoisted.shellFlag = false;
		localStorage.removeItem("ao.crew.sendTo");
		hoisted.workspaces = [{ id: PROJECT, name: "Notes", kind: "local" }];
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
		expect(hoisted.navigate).toHaveBeenCalledWith({ to: "/projects/$projectId/crew/manage", params: { projectId: PROJECT } });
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
		expect(hoisted.navigate).toHaveBeenCalledWith({ to: "/projects/$projectId/crew", params: { projectId: PROJECT }, search: { job: job.id } });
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
		hoisted.workspaces = [{ id: PROJECT, name: "Notes", kind: "local", shared: true }];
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

	it("renders the visible Who works switch, readout, and session-scoped descriptions when shell is enabled", async () => {
		hoisted.shellFlag = true;
		const { start } = renderStart();
		const whoWorks = await screen.findByTestId("crew-who-works");
		await waitFor(() => expect(whoWorks.dataset.crewAvailable).toBe("true"));
		expect(whoWorks.dataset.crewSendTo).toBe("crew");
		expect(start()?.chip).toBeNull();
		expect(screen.getByTestId("crew-start-settings-summary")).toBeTruthy();
		expect(screen.queryByTestId("single-agent-picker")).toBeNull();
		expect(screen.getByTestId("crew-start-readout").textContent).toBe("captain plans first · nothing is built before your yes");
		expect(screen.getByTestId("crew-who-works-crew").getAttribute("aria-pressed")).toBe("true");
		expect(screen.getByTestId("crew-who-works-agent").getAttribute("aria-pressed")).toBe("false");

		// Captain's @ suggestion uses session vocabulary rather than "job".
		const suggestions = start()?.mentions?.customSuggestions?.("") ?? [];
		const captain = suggestions.find((s) => s.label === "Captain");
		expect(captain?.detail).toBe("Plans every session and asks for your yes");

		// Switching to One agent updates heading to "New session" and hides the crew strip.
		fireEvent.click(screen.getByTestId("crew-who-works-agent"));
		expect(whoWorks.dataset.crewSendTo).toBe("agent");
		expect(screen.getByTestId("crew-start-heading").textContent).toBe("New session");
		expect(screen.queryByTestId("crew-start-strip")).toBeNull();
		expect(screen.getByTestId("single-agent-picker")).toBeTruthy();
		expect(start()?.send).toBeUndefined();

		// Switching back to Crew restores strip and crew send.
		fireEvent.click(screen.getByTestId("crew-who-works-crew"));
		expect(whoWorks.dataset.crewSendTo).toBe("crew");
		expect(screen.getByTestId("crew-start-strip")).toBeTruthy();
		expect(start()?.send).toBeDefined();
	});

	it("shows One agent only in Who works for Quick sessions and non-crew projects when shell is enabled", async () => {
		hoisted.shellFlag = true;
		const { start } = renderStart(false, false, STANDALONE_WORKSPACE_ID);
		const whoWorks = await screen.findByTestId("crew-who-works");
		expect(whoWorks.dataset.crewAvailable).toBe("false");
		expect(whoWorks.dataset.crewSendTo).toBe("agent");
		expect(screen.getByTestId("crew-start-heading").textContent).toBe("New quick session");
		expect(screen.getByTestId("crew-who-works-agent")).toBeTruthy();
		expect(screen.queryByTestId("crew-who-works-crew")).toBeNull();
		expect(start()?.send).toBeUndefined();
	});

	it("renders NewSessionHeader breadcrumbs for project and quick sessions and falls back Home on Esc with no history", () => {
		hoisted.shellFlag = true;
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const { rerender } = render(
			<QueryClientProvider client={qc}>
				<NewSessionHeader projectId={PROJECT} />
			</QueryClientProvider>,
		);
		expect(screen.getByTestId("session-crumb-parent").textContent).toBe("Notes");
		expect(screen.getByTestId("session-crumb-current").textContent).toBe("New session");
		fireEvent.click(screen.getByTestId("session-crumb-parent"));
		expect(hoisted.navigate).toHaveBeenCalledWith({ to: "/projects/$projectId", params: { projectId: PROJECT } });

		// Esc with no router history navigates Home.
		hoisted.canGoBack = false;
		fireEvent.keyDown(window, { key: "Escape" });
		expect(hoisted.routerNavigate).toHaveBeenCalledWith({ to: "/" });

		// Quick session shows Quick sessions > New quick session.
		rerender(
			<QueryClientProvider client={qc}>
				<NewSessionHeader projectId={STANDALONE_WORKSPACE_ID} />
			</QueryClientProvider>,
		);
		expect(screen.getByTestId("session-crumb-parent").textContent).toBe("Quick sessions");
		expect(screen.getByTestId("session-crumb-current").textContent).toBe("New quick session");
		fireEvent.click(screen.getByTestId("session-crumb-parent"));
		expect(hoisted.navigate).toHaveBeenCalledWith({ to: "/" });
	});

	it("toggles CrewWhoWorksSwitch directly between One agent and Crew", () => {
		const onChoose = vi.fn();
		render(<CrewWhoWorksSwitch crewAvailable sendTo="crew" onChoose={onChoose} />);
		fireEvent.click(screen.getByTestId("crew-who-works-agent"));
		expect(onChoose).toHaveBeenCalledWith("agent");
	});

	it("NewSessionHeader yields Escape when pending, when history exists, or when an overlay closes on Esc, and hides for report", () => {
		hoisted.shellFlag = true;
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const { rerender } = render(
			<QueryClientProvider client={qc}>
				<NewSessionHeader projectId={PROJECT} pending />
			</QueryClientProvider>,
		);

		// Pending launch absorbs Escape.
		hoisted.canGoBack = false;
		fireEvent.keyDown(window, { key: "Escape" });
		expect(hoisted.routerNavigate).not.toHaveBeenCalled();

		// History available defers to NewChatPage's history back.
		rerender(
			<QueryClientProvider client={qc}>
				<NewSessionHeader projectId={PROJECT} pending={false} />
			</QueryClientProvider>,
		);
		hoisted.canGoBack = true;
		fireEvent.keyDown(window, { key: "Escape" });
		expect(hoisted.routerNavigate).not.toHaveBeenCalled();

		// Open overlay snapped during capture absorbs Escape even if dismissed before bubble.
		hoisted.canGoBack = false;
		const menu = document.createElement("div");
		menu.setAttribute("data-slot", "dropdown-menu-content");
		menu.setAttribute("data-state", "open");
		document.body.appendChild(menu);
		const dismissOnCapture = () => {
			menu.setAttribute("data-state", "closed");
		};
		document.addEventListener("keydown", dismissOnCapture, true);
		try {
			fireEvent.keyDown(document.body, { key: "Escape" });
		} finally {
			document.removeEventListener("keydown", dismissOnCapture, true);
			menu.remove();
		}
		expect(hoisted.routerNavigate).not.toHaveBeenCalled();

		// Report mode renders no header.
		rerender(
			<QueryClientProvider client={qc}>
				<NewSessionHeader projectId={PROJECT} report />
			</QueryClientProvider>,
		);
		expect(screen.queryByTestId("new-session-header")).toBeNull();
	});
});
