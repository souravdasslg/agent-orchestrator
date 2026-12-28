import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AoError } from "../../../../../packages/shared/telemetry/ao-error";
import { crewQueryRoot } from "../../hooks/useCrew";
import { workspaceQueryKey } from "../../hooks/useWorkspaceQuery";
import { CrewClientContext } from "../../lib/crew/crew-client";
import { createCrewFake } from "../../lib/crew/crew-fake";
import { appI18n } from "../../i18n";
import { useUiStore } from "../../stores/ui-store";
import type { CrewRouteOptions } from "../../lib/crew/crew-room-route";
import { takeComposerHandoff } from "../../lib/chat-context-bus";
import { readChatSessionDraft } from "../../lib/chat-drafts";
import { typeInLexicalEditor } from "../../test/lexical";
import type { CrewJob, CrewRoomMessage } from "../../types/crew";
import type { WorkspaceSummary } from "../../types/workspace";
import { TooltipProvider } from "../ui/tooltip";
import * as Live from "./CrewLiveContext";
import { CrewRoom } from "./CrewRoom";

const hoisted = vi.hoisted(() => ({
	shellOn: true,
	drawsComposer: true,
	live: undefined as Live.CrewLiveContextValue | null | undefined,
	navigate: vi.fn(),
	onMount: undefined as ((sessionId: string) => void) | undefined,
}));

vi.mock("../../lib/shell/shell-flag", () => ({ shellEnabled: () => hoisted.shellOn }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
	...(await importOriginal<typeof import("@tanstack/react-router")>()),
	useNavigate: () => hoisted.navigate,
}));
vi.mock("../SessionView", () => ({
	SessionView: ({ sessionId }: { sessionId: string }) => {
		hoisted.live = Live.useCrewLiveContext();
		hoisted.onMount?.(sessionId);
		return (
			<div data-testid="live-session" data-session={sessionId}>
				{hoisted.drawsComposer ? <div data-testid="live-composer"><Live.CrewDockSlot /></div> : null}
			</div>
		);
	},
}));

vi.mock("../SessionFileExplorer", () => ({
	SessionFileExplorer: ({ sessionId }: { sessionId: string }) => <div data-testid="files" data-session={sessionId} />,
}));

const PROJECT = "notes";
const STAGED = "Attached files (read these files in the workspace):\n- .ao/attachments/attachment-1.pdf";
const SEATS: CrewJob["seats"] = [
	{ memberId: "captain", state: "idle", sessionId: "s-captain" },
	{ memberId: "builder", state: "working", sessionId: "s-builder" },
	{ memberId: "qa", state: "idle", sessionId: "s-qa" },
];

async function setup(overrides: Partial<CrewJob> = {}, selectedMemberId?: string, roster?: () => Promise<never>) {
	const fake = createCrewFake({ autoAdvanceMs: null, storage: null, initialScenario: "running" });
	if (roster) vi.spyOn(fake, "listMembers").mockImplementation(roster);
	const post = vi.spyOn(fake, "post");
	const [running] = await fake.listJobs(PROJECT);
	const job: CrewJob = { ...running, pen: "builder", seats: SEATS, ...overrides };
	const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
	client.setQueryData(workspaceQueryKey, [{
		id: PROJECT, name: "Notes", path: "/tmp/notes",
		sessions: SEATS.map((seat) => ({
			id: seat.sessionId, workspaceId: PROJECT, workspaceName: "Notes", title: seat.memberId, provider: "codex", mode: "chat",
			status: seat.state === "working" ? "working" : "idle", activity: { state: seat.state === "working" ? "active" : "idle", lastActivityAt: "2026-12-22T09:05:00Z" }, prs: [], createdAt: "2026-12-22T09:00:00Z", updatedAt: "2026-12-22T09:05:00Z",
		})),
	}] as unknown as WorkspaceSummary[]);
	const view = (change: Partial<CrewJob> = {}, member = selectedMemberId) => (
		<QueryClientProvider client={client}>
			<TooltipProvider>
				<CrewClientContext.Provider value={fake}>
					<CrewRoom job={{ ...job, ...change }} projectName="Notes" selectedMemberId={member} />
				</CrewClientContext.Provider>
			</TooltipProvider>
		</QueryClientProvider>
	);
	const rendered = render(view());
	if (roster) await act(async () => { await new Promise((done) => setTimeout(done, 30)); });
	else await screen.findAllByText("Builder");
	return { client, fake, post, job, show: (change?: Partial<CrewJob>, member?: string) => rendered.rerender(view(change, member)) };
}

const send = (text: string, options?: CrewRouteOptions, clientMessageId = "m1") =>
	act(async () => hoisted.live!.onCrewSend(text, undefined, clientMessageId, options));

describe("a crew session around a member's live chat", () => {
	beforeEach(() => {
		hoisted.shellOn = true;
		hoisted.drawsComposer = true;
		hoisted.live = undefined;
		hoisted.onMount = undefined;
		useUiStore.setState({ inspectorSessions: {} });
		hoisted.navigate.mockReset();
		window.localStorage.clear();
	});

	it("keeps the opened member's chat when editing passes on", async () => {
		const { show } = await setup();
		expect(screen.getByTestId("live-session").dataset.session).toBe("s-builder");
		show({ pen: "qa" });
		expect(screen.getByTestId("live-session").dataset.session).toBe("s-builder");
		show({ id: "another-job", pen: "qa" });
		expect(screen.getByTestId("live-session").dataset.session).toBe("s-qa");
	});

	it("opens the link's member at once, also before the roster loads", async () => {
		const mounted: string[] = [];
		hoisted.onMount = (sessionId) => mounted.push(sessionId);
		await setup({}, "qa");
		expect([...new Set(mounted)]).toEqual(["s-qa"]);
	});

	it("goes by the live session, not the seat's last word, for who is editing", async () => {
		await setup({ seats: SEATS.map((seat) => ({ ...seat, state: seat.memberId === "qa" ? "working" : seat.state })), pen: "qa" });
		expect(screen.getByTestId("crew-editing-bar").textContent).toContain("QA's turn to edit");
		expect(document.querySelector('[data-crew-seat="qa"] [data-crew-state="working"]')).toBeNull();
		expect(screen.getByTestId("crew-switch-qa")).not.toHaveAccessibleName(/Editing/);
	});

	it("words a session's status in the app's language", async () => {
		const { client, show } = await setup({ seats: SEATS.map(({ memberId, state, sessionId }) => ({ memberId, state, sessionId })) });
		await appI18n.changeLanguage("de");
		try {
			act(() => void client.setQueryData<WorkspaceSummary[]>(workspaceQueryKey, (all) => all!.map((workspace) => ({
				...workspace, sessions: workspace.sessions.map((session) => ({ ...session, displayStatus: "Working", activity: { state: "active", lastActivityAt: "2026-12-22T09:05:00Z" } })),
			}))));
			show();
			await waitFor(() => expect(screen.getByTestId("crew-active-seat-builder").textContent).toContain("In Arbeit"));
			expect(document.body.textContent).not.toContain("Working");
		} finally {
			await appI18n.changeLanguage("en");
		}
	});

	it("shows the open member's files, also when no owner session is known", async () => {
		await setup({}, "qa");
		act(() => hoisted.live!.onOpenFiles());
		expect(screen.getByTestId("files").dataset.session).toBe("s-qa");
		cleanup();
		await setup({ ownerSessionId: "s-captain" }, "builder");
		act(() => hoisted.live!.onOpenFiles());
		expect(screen.getByTestId("files").dataset.session).toBe("s-builder");
	});

	it.each([undefined, "s-captain"])("gives the open member's Browser a place in the crew's panel, and badges it while hidden (owner session %s)", async (ownerSessionId) => {
		await setup({ ownerSessionId }, "builder");
		expect(hoisted.live!.browserSlot).toBeNull();
		act(() => useUiStore.getState().setBrowserUnseen("s-builder", true));
		expect(screen.getByTestId("browser-unseen-indicator")).toBeTruthy();
		act(() => hoisted.live!.onShowBrowser(true));
		expect(screen.getByTestId("inspector-tab-browser")).toHaveAttribute("aria-selected", "true");
		expect(hoisted.live!.browserSlot).toBe(screen.getByTestId("crew-browser-slot"));
		act(() => hoisted.live!.onShowBrowser(false));
		expect(hoisted.live!.browserSlot).toBeNull();
	});

	it("keeps the room in the middle while the shell is off", async () => {
		hoisted.shellOn = false;
		await setup();
		expect(screen.queryByTestId("live-session")).toBeNull();
		expect(screen.getByLabelText("Message the agent")).toBeTruthy();
	});

	it("draws the dock once: in the composer, or in the room while no composer does", async () => {
		const pausedAt = "2026-12-22T09:30:00Z";
		const { show } = await setup({ pausedAt }, "qa");
		expect(within(screen.getByTestId("live-composer")).getByTestId("crew-paused-banner")).toBeTruthy();
		expect(screen.queryByTestId("crew-live-dock")).toBeNull();
		hoisted.drawsComposer = false;
		show({ pausedAt }, "builder");
		expect(within(screen.getByTestId("crew-live-dock")).getByTestId("crew-paused-banner")).toBeTruthy();
	});

	it("keeps a plan change being written when another member is opened", async () => {
		const { show } = await setup({ phase: "awaiting_approval" }, "captain");
		const planDock = () => within(screen.getByTestId("crew-plan-dock"));
		fireEvent.click(planDock().getByRole("button", { name: "Change plan" }));
		fireEvent.change(planDock().getByRole("textbox"), { target: { value: "Use SQLite" } });
		show({}, "qa");
		expect(planDock().getByRole("textbox")).toHaveValue("Use SQLite");
	});

	it("sends a failed plan change again under the same id, also after opening another member", async () => {
		const { post, show } = await setup({ phase: "awaiting_approval" }, "captain");
		const planDock = () => within(screen.getByTestId("crew-plan-dock"));
		const sendChange = () => fireEvent.click(planDock().getByRole("button", { name: "Send" }));
		post.mockRejectedValueOnce(new Error("offline"));
		fireEvent.click(planDock().getByRole("button", { name: "Change plan" }));
		fireEvent.change(planDock().getByRole("textbox"), { target: { value: "Use SQLite" } });
		sendChange();
		await waitFor(() => expect(planDock().getByRole("alert").textContent).toContain("offline"));
		show({}, "qa");
		sendChange();
		await waitFor(() => expect(planDock().queryByRole("textbox")).toBeNull());
		const [first, second] = post.mock.calls;
		expect(second).toEqual(first);
		fireEvent.click(planDock().getByRole("button", { name: "Change plan" }));
		expect(planDock().getByRole("textbox")).toHaveValue("");
	});

	it("moves a draft into the member's live chat when its session starts", async () => {
		const { job, show } = await setup({ seats: [SEATS[0], SEATS[1], { memberId: "qa", state: "idle", standby: true }] }, "qa");
		await typeInLexicalEditor(screen.getByRole("combobox", { name: "Message the agent" }), "Check the login page");
		await waitFor(() => expect(readChatSessionDraft(`crew:${job.id}:qa`).composer.text).toBe("Check the login page"));
		show({ seats: SEATS }, "qa");
		expect(screen.getByTestId("live-session").dataset.session).toBe("s-qa");
		expect(takeComposerHandoff("s-qa")).toEqual({ text: "Check the login page", send: false });
		expect(readChatSessionDraft(`crew:${job.id}:qa`).composer.text).toBe("");
	});

	it("leaves a failed message to the composer that keeps it", async () => {
		const { post } = await setup();
		post.mockRejectedValueOnce(new Error("offline"));
		await act(async () => { await expect(hoisted.live!.onCrewSend("@QA hi", undefined, "m1")).rejects.toThrow("offline"); });
		await act(async () => { await new Promise((done) => setTimeout(done, 30)); });
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it.each([
		["failed", () => Promise.reject(new Error("down"))],
		["is loading", () => new Promise<never>(() => {})],
	])("does not call a working crew idle while the roster %s", async (_state, roster) => {
		await setup({}, undefined, roster);
		expect(screen.queryByTestId("crew-idle-banner")).toBeNull();
		expect(screen.queryByText("No one is editing")).toBeNull();
		expect(screen.getByTestId("crew-editing-bar").textContent).toContain("builder is editing");
	});

	it("offers no way back from a live member, since leaving it would change nothing", async () => {
		await setup({}, "qa");
		expect(screen.queryByTestId("crew-member-back-to-room")).toBeNull();
	});

	it("opens changed files in the crew session's own panel", async () => {
		await setup();
		expect(screen.getByTestId("inspector-tab-files")).toHaveAttribute("aria-selected", "false");
		act(() => hoisted.live!.onOpenFiles());
		expect(screen.getByTestId("inspector-tab-files")).toHaveAttribute("aria-selected", "true");
	});

	describe("a message typed in the open member's chat", () => {
		it("stays with the open member unless it names someone", async () => {
			const { post } = await setup();
			expect(await send("Keep going")).toBe(false);
			expect(await send("@QA please test this")).toBe(true);
			expect(await send("@all stop")).toBe(true);
			expect(post.mock.calls.map(([, text, ids]) => [text, ids])).toEqual([["@QA please test this", ["qa"]], ["@all stop", []]]);
		});

		it("waits in the open member's own chat while another member edits, with its files", async () => {
			const { post } = await setup({}, "qa");
			expect(await send("Add a test")).toBe(false);
			expect(await send("Match this image", { hasFiles: true })).toBe(false);
			expect(post).not.toHaveBeenCalled();
		});

		it("leaves slash commands to the open session", async () => {
			const { post } = await setup();
			expect(await send("/btw what does @QA do?")).toBe(false);
			expect(post).not.toHaveBeenCalled();
		});

		it("says the session is closed instead of giving the open member a message for someone else", async () => {
			const { post } = await setup({ phase: "done" });
			post.mockRejectedValue(new AoError("CREW_JOB_CLOSED", "crew job is closed"));
			await expect(hoisted.live!.onCrewSend("@QA one more thing", undefined, "m1")).rejects.toMatchObject({ code: "CREW_JOB_CLOSED", message: "This crew session is closed" });
			post.mockRejectedValue(new AoError("CREW_MESSAGE_TOO_LONG", "too long"));
			await expect(hoisted.live!.onCrewSend("@QA one more thing", undefined, "m1")).rejects.toThrow("at most 10000 characters");
		});

		it("is posted under the composer's own id, also after another member's chat was opened in between", async () => {
			const { post, show } = await setup();
			post.mockRejectedValueOnce(new Error("offline"));
			await expect(hoisted.live!.onCrewSend("@QA test it", undefined, "m1")).rejects.toThrow("offline");
			show({ id: "another-job" });
			show();
			expect(await send("@QA test it")).toBe(true);
			expect(await send("@QA test it", undefined, "m2")).toBe(true);
			expect(post.mock.calls.map((call) => call[3])).toEqual(["m1", "m1", "m2"]);
		});

		it("counts a file the composer staged into the text as a file", async () => {
			const { post } = await setup();
			await expect(hoisted.live!.onCrewSend(`@QA see this\n\n${STAGED}`, undefined, "m1")).rejects.toThrow("Files can't go to the crew yet");
			expect(await send(`@Builder see this\n\n${STAGED}`)).toBe(false);
			expect(post).not.toHaveBeenCalled();
		});

		it("says files can't go to the room instead of losing the mention", async () => {
			const { post } = await setup();
			await expect(hoisted.live!.onCrewSend("@QA see this", undefined, "m1", { hasFiles: true })).rejects.toThrow("Files can't go to the crew yet");
			expect(await send("@Builder see this", { hasFiles: true })).toBe(false);
			expect(await send("@Builder faster", { steering: true })).toBe(false);
			expect(await send("@QA look too", { steering: true })).toBe(true);
			expect(post).toHaveBeenCalledTimes(1);
		});
	});

	describe("Team chat", () => {
		const user = () => userEvent.setup({ pointerEventsCheck: 0 });
		const input = () => screen.getByTestId<HTMLTextAreaElement>("crew-team-chat-input");
		const type = (value: string) => fireEvent.change(input(), { target: { value } });

		it("keeps what was typed while another tab is open, and shares it with no other job", async () => {
			const { show } = await setup();
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			type("Half a thought");
			await user().click(screen.getByTestId("crew-panel-tab-crew"));
			await user().click(screen.getByTestId("inspector-tab-files"));
			await user().click(screen.getByTestId("inspector-tab-crew"));
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			expect(input().value).toBe("Half a thought");
			show({ id: "another-job" });
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			expect(input().value).toBe("");
			show();
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			expect(input().value).toBe("Half a thought");
		});

		it("keeps what was typed after the crew session was left", async () => {
			await setup();
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			type("Half a thought");
			cleanup();
			await setup();
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			expect(input().value).toBe("Half a thought");
		});

		it("keeps a failed message to send again under its own id, beside what was typed since", async () => {
			const { post } = await setup();
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			let fail = () => {};
			post.mockImplementation(() => new Promise((_resolve, reject) => { fail = () => reject(new Error("offline")); }));
			type("First");
			fireEvent.click(screen.getByTestId("crew-team-chat-send"));
			await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
			type("Second");
			await act(async () => fail());
			expect((await screen.findByRole("alert")).textContent).toContain("offline");
			expect(input().value).toBe("Second");
			const unsent = () => screen.queryByTestId("unsent-message-strip");
			expect(unsent()?.textContent).toContain("First");

			post.mockResolvedValue({} as never);
			fireEvent.click(within(unsent()!).getByRole("button", { name: "Retry" }));
			await waitFor(() => expect(unsent()).toBeNull());
			expect(screen.queryByRole("alert")).toBeNull();
			fireEvent.click(screen.getByTestId("crew-team-chat-send"));
			await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
			const sent = post.mock.calls.map(([, text, , id]) => ({ text, id }));
			expect(sent.map(({ text }) => text)).toEqual(["First", "First", "Second"]);
			expect(sent[1].id).toBe(sent[0].id);
			expect(sent[2].id).not.toBe(sent[0].id);
			await waitFor(() => expect(input().value).toBe(""));
		});

		it("sends an unsent message before the next one, and a discarded one never", async () => {
			const { post } = await setup();
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			const sendText = async (value: string, calls: number) => {
				type(value);
				fireEvent.click(screen.getByTestId("crew-team-chat-send"));
				await waitFor(() => expect(post).toHaveBeenCalledTimes(calls));
			};
			post.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({} as never);
			await sendText("First", 1);
			await screen.findByTestId("unsent-message-strip");
			await sendText("Second", 3);
			expect(post.mock.calls.map(([, text]) => text)).toEqual(["First", "First", "Second"]);

			post.mockReset().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({} as never);
			await sendText("Third", 1);
			fireEvent.click(within(await screen.findByTestId("unsent-message-strip")).getByRole("button", { name: "Discard unsent message" }));
			await sendText("Fourth", 2);
			expect(post.mock.calls.map(([, text]) => text)).toEqual(["Third", "Fourth"]);
		});

		it("gives a refused message back to the box, with the reason", async () => {
			const { post } = await setup();
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			post.mockRejectedValue(new AoError("CREW_JOB_CLOSED", "crew job is closed"));
			type("Too late");
			fireEvent.click(screen.getByTestId("crew-team-chat-send"));
			expect((await screen.findByRole("alert")).textContent).toContain("This crew session is closed");
			await waitFor(() => expect(input().value).toBe("Too late"));
			expect(screen.queryByTestId("unsent-message-strip")).toBeNull();
		});

		it("shows why a message was refused when its answer came after another tab", async () => {
			const { post } = await setup();
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			let refuse = () => {};
			post.mockImplementation(() => new Promise((_, reject) => { refuse = () => reject(new AoError("CREW_JOB_CLOSED", "closed")); }));
			type("Hello");
			fireEvent.click(screen.getByTestId("crew-team-chat-send"));
			await waitFor(() => expect(post).toHaveBeenCalled());
			await user().click(screen.getByTestId("crew-panel-tab-crew"));
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			await act(async () => refuse());
			await waitFor(() => expect(input().value).toBe("Hello"));
			expect(screen.getByRole("alert").textContent).toContain("This crew session is closed");
		});

		it("is announced as a log, and is where it was left after another tab, with its error", async () => {
			const { post, show } = await setup();
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			post.mockRejectedValue(new Error("offline"));
			type("Hello");
			fireEvent.click(screen.getByTestId("crew-team-chat-send"));
			await screen.findByRole("alert");
			const list = screen.getByRole("log", { name: "Team chat" });
			expect(list).toHaveAttribute("tabindex", "0");
			Object.defineProperties(list, { scrollHeight: { value: 900, configurable: true }, clientHeight: { value: 300, configurable: true } });
			list.scrollTop = 120;
			fireEvent.scroll(list);
			await user().click(screen.getByTestId("crew-panel-tab-crew"));
			expect(screen.queryByRole("log")).toBeNull();
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			expect(screen.getByRole("log").scrollTop).toBe(120);
			expect(screen.getByRole("alert").textContent).toContain("offline");

			act(() => input().focus());
			show({ ownerSessionId: "s-captain" });
			await waitFor(() => expect(input()).toHaveFocus());
		});

		it("draws the newest messages of a long room, and older ones when asked", async () => {
			const { client, job } = await setup();
			const messages: CrewRoomMessage[] = Array.from({ length: 90 }, (_, index) => ({
				id: `m${index}`, jobId: job.id, sequence: index + 1, author: { kind: "user" }, kind: "post", text: `Message ${index + 1}`, mentions: [], createdAt: "2026-12-22T09:00:00Z",
			}));
			act(() => void client.setQueryData([...crewQueryRoot, "room", job.id], messages));
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			expect(screen.queryByText("Message 30")).toBeNull();
			expect(screen.getByText("Message 31")).toBeTruthy();
			await user().click(screen.getByTestId("crew-team-chat-older"));
			expect(screen.getByText("Message 1")).toBeTruthy();
			expect(screen.queryByTestId("crew-team-chat-older")).toBeNull();
		});

		it("keeps the message someone reads back to when new ones arrive", async () => {
			const { client, job } = await setup();
			const say = (count: number) => act(() => void client.setQueryData([...crewQueryRoot, "room", job.id], Array.from({ length: count }, (_, index) => ({
				id: `m${index}`, jobId: job.id, sequence: index + 1, author: { kind: "user" }, kind: "post", text: `Message ${index + 1}`, mentions: [], createdAt: "2026-12-22T09:00:00Z",
			}))));
			say(90);
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			const list = screen.getByTestId("crew-team-chat-list");
			Object.defineProperties(list, { scrollHeight: { value: 900, configurable: true }, clientHeight: { value: 300, configurable: true } });
			list.scrollTop = 100;
			fireEvent.scroll(list);
			say(95);
			expect(await screen.findByText("Message 95")).toBeTruthy();
			expect(screen.getByText("Message 31")).toBeTruthy();
		});

		it("follows new messages only from the end of the list", async () => {
			const { client, fake, job } = await setup();
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			const list = screen.getByTestId("crew-team-chat-list");
			Object.defineProperties(list, { scrollHeight: { value: 900, configurable: true }, clientHeight: { value: 300, configurable: true } });
			const arrives = async (text: string) => {
				await act(async () => {
					await fake.post(job.id, text, []);
					await client.invalidateQueries({ queryKey: crewQueryRoot });
				});
				await screen.findAllByText(text);
			};
			list.scrollTop = 600;
			fireEvent.scroll(list);
			await arrives("At the end");
			expect(list.scrollTop).toBe(900);
			list.scrollTop = 100;
			fireEvent.scroll(list);
			await arrives("Reading further up");
			expect(list.scrollTop).toBe(100);
		});

		it("takes no message once the job is closed", async () => {
			await setup({ phase: "done" });
			await user().click(screen.getByTestId("crew-panel-tab-team-chat"));
			expect(input()).toBeDisabled();
			expect(input().placeholder).toBe("This crew session is closed");
		});
	});
});
