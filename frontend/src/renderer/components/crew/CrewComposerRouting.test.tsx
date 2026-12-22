import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AoError } from "../../../../../packages/shared/telemetry/ao-error";
import { chatFixtureLongHistory } from "../../lib/chat-fixture";
import { DEFAULT_CREW } from "../../lib/crew/crew-fixtures";
import { type SessionCanvas, sessionCanvasQueryKey } from "../../hooks/useSessionCanvas";
import { useUiStore } from "../../stores/ui-store";
import { artifactCommentsKey, artifactCommentsSessionKey, useArtifactCommentsStore } from "../../stores/artifact-comments-store";
import { typeInLexicalEditor } from "../../test/lexical";
import { renderChat } from "../../test/render-chat";
import type { ConversationSnapshot } from "../../types/conversation";
import { ChatWorkspace, SENT_OUTSIDE_TRANSCRIPT } from "../chat/ChatWorkspace";
import { CrewLiveContext, useCrewComposerRoute, useCrewEdit, useCrewSteer } from "./CrewLiveContext";
import { crewLiveFixture } from "./crew-live-fixture";

vi.mock("../NotificationCenter", () => ({ NotificationCenter: () => null }));

const builder = DEFAULT_CREW.find((member) => member.id === "builder")!;
const history = chatFixtureLongHistory(3);
const running: ConversationSnapshot = {
	...history,
	turns: history.turns.map((turn, index) => (index === history.turns.length - 1 ? { ...turn, state: "running" as const, completedAt: undefined } : turn)),
};
const queued: ConversationSnapshot = {
	...running,
	turns: [...running.turns, { id: "queued", state: "queued", requestedAt: "2026-12-22T09:00:00Z" }],
	items: [...running.items, { kind: "message", id: "queued-message", turnId: "queued", role: "user", origin: "human", streaming: false, text: "queued text", sequence: 9_999, revision: 0, createdAt: "2026-12-22T09:00:00Z" }],
};

const post = vi.fn();
const send = vi.fn();
const steer = vi.fn();
const save = vi.fn();
const stage = vi.fn();

let chats = 0;

function Chat({ snapshot }: { snapshot: ConversationSnapshot }) {
	const route = useCrewComposerRoute(DEFAULT_CREW, builder, post);
	return (
		<CrewLiveContext.Provider value={crewLiveFixture({ members: DEFAULT_CREW, ...route })}>
			<MemberChat snapshot={{ ...snapshot, sessionId: `s-builder-${chats}` }} route={route} />
		</CrewLiveContext.Provider>
	);
}

function MemberChat({ snapshot, route }: { snapshot: ConversationSnapshot; route: ReturnType<typeof useCrewComposerRoute> }) {
	return (
		<ChatWorkspace
			snapshot={snapshot}
			crewRoute={route}
			onSteer={useCrewSteer(steer)}
			onEditQueuedTurn={save}
			onStageAttachments={stage}
			onSend={async (text, attachments, clientMessageId, _excerpts, _files, _display, mentions) =>
				(await route.onCrewSend(text, mentions, clientMessageId, { hasFiles: Boolean(attachments?.length) })) ? SENT_OUTSIDE_TRANSCRIPT : send(text)}
		/>
	);
}

const box = () => screen.getByRole("combobox", { name: "Message the agent" });
const pressEnter = () => userEvent.keyboard("{Enter}");
const pressSteer = () => userEvent.keyboard("{Control>}{Enter}{/Control}");
const unsent = () => screen.queryByTestId("unsent-message-strip");
const postedIds = () => post.mock.calls.map(([input]) => input.clientMessageId);

describe("a message for the crew typed in a member's own chat", () => {
	beforeEach(() => {
		chats += 1;
		window.localStorage.clear();
		for (const mock of [post, send, steer, save, stage]) mock.mockReset();
		post.mockResolvedValue({});
		send.mockResolvedValue(undefined);
		steer.mockResolvedValue({ status: "accepted" });
	});
	afterEach(() => {
		vi.restoreAllMocks();
		useArtifactCommentsStore.setState({ pending: {}, sending: {}, focused: {}, focusStack: {}, reviewOpenFor: null });
	});

	it("comes back to the box with the room's reason when it carries a file, and nothing is posted", async () => {
		stage.mockResolvedValue([".ao/attachments/attachment-1.pdf"]);
		vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:plan");
		renderChat(<Chat snapshot={history} />);
		fireEvent.paste(box(), { clipboardData: { files: [new File(["%PDF"], "plan.pdf", { type: "application/pdf" })], items: [] } });
		const file = await screen.findByRole("button", { name: "Remove plan.pdf" });
		await typeInLexicalEditor(box(), "@QA see this");
		await pressEnter();
		await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Files can't go to the crew yet"));
		expect(box()).toHaveTextContent("@QA see this");
		expect(file).toBeInTheDocument();
		expect(unsent()).toBeNull();
		expect(post).not.toHaveBeenCalled();
		expect(send).not.toHaveBeenCalled();
	});

	it.each([
		["CREW_JOB_CLOSED", "This crew session is closed"],
		["CREW_MESSAGE_TOO_LONG", "at most 10000 characters"],
	])("comes back to the box when the daemon refuses it with %s", async (code, reason) => {
		post.mockRejectedValue(new AoError(code, "refused"));
		renderChat(<Chat snapshot={history} />);
		await typeInLexicalEditor(box(), "@QA look");
		await pressEnter();
		await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(reason));
		expect(box()).toHaveTextContent("@QA look");
		expect(unsent()).toBeNull();
	});

	it("is retried under the same id after the chat was closed, and the same words later are a new post", async () => {
		post.mockRejectedValueOnce(new Error("offline"));
		const first = renderChat(<Chat snapshot={history} />);
		await typeInLexicalEditor(box(), "@QA continue");
		await pressEnter();
		await waitFor(() => expect(unsent()).toHaveTextContent("@QA continue"));
		first.unmount();

		renderChat(<Chat snapshot={history} />);
		await userEvent.click(await screen.findByRole("button", { name: "Retry" }));
		await waitFor(() => expect(unsent()).toBeNull());
		await typeInLexicalEditor(box(), "@QA continue");
		await pressEnter();
		await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
		const [lost, retried, later] = postedIds();
		expect(retried).toBe(lost);
		expect(later).not.toBe(lost);
		expect(send).not.toHaveBeenCalled();
	});

	it("leaves no guidance in the open member's transcript when it steers", async () => {
		renderChat(<Chat snapshot={running} />);
		await typeInLexicalEditor(box(), "@QA stop there");
		await pressSteer();
		await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(box()).toHaveTextContent(""));
		expect(screen.getByRole("log")).not.toHaveTextContent("@QA stop there");
		expect(steer).not.toHaveBeenCalled();

		await typeInLexicalEditor(box(), "Only the unit ones");
		await pressSteer();
		await waitFor(() => expect(steer).toHaveBeenCalledTimes(1));
		expect(screen.getByRole("log")).toHaveTextContent("Only the unit ones");
	});

	it("comes back to the box with the reason when the room refuses it as steering", async () => {
		post.mockRejectedValue(new AoError("CREW_JOB_CLOSED", "refused"));
		renderChat(<Chat snapshot={running} />);
		await typeInLexicalEditor(box(), "@QA stop there");
		await pressSteer();
		expect(await screen.findByText("This crew session is closed")).toBeInTheDocument();
		expect(box()).toHaveTextContent("@QA stop there");
	});

	it.each([["a message", history, pressEnter], ["steering", running, pressSteer]] as const)("leaves the open artifact's comments for the member when it is %s", async (_name, snapshot, press) => {
		const key = artifactCommentsKey(`s-builder-${chats}`, "notes.md");
		const store = useArtifactCommentsStore.getState();
		store.add(key, "notes.md", { place: { kind: "file" }, feedback: "Shorter." });
		store.holdFocus(artifactCommentsSessionKey(`s-builder-${chats}`), Symbol("view"), { key, path: "notes.md", name: "notes.md", send: vi.fn() });
		renderChat(<Chat snapshot={snapshot} />);
		await typeInLexicalEditor(box(), "@QA look");
		await press();
		await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
		expect(post.mock.calls[0]![0]).toMatchObject({ text: "@QA look", mentions: ["qa"] });
		expect(useArtifactCommentsStore.getState().pending[key]?.comments).toHaveLength(1);
	});

	it.each([["for the crew", "@QA look", () => post.mock.calls[0]?.[0].text, false], ["for the member", "Look here", () => send.mock.calls[0]?.[0], true]] as const)(
		"takes a comment on the design canvas along only when it is not for the crew: %s", async (_name, text, sent, carries) => {
			const { developerMode } = useUiStore.getState();
			const sessionId = `s-builder-${chats}`;
			const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
			client.setQueryData(["settings"], { canvas: true });
			client.setQueryData<SessionCanvas>(sessionCanvasQueryKey(sessionId), {
				frames: [], revision: 1, comments: [{ id: "c1", frameId: "f1", text: "Wider button", x: 0, y: 0, createdAt: "2026-12-22T09:00:00Z" }],
			});
			useUiStore.setState({ developerMode: true });
			try {
				renderChat(<QueryClientProvider client={client}><Chat snapshot={history} /></QueryClientProvider>);
				await typeInLexicalEditor(box(), text);
				await pressEnter();
				await waitFor(() => expect(sent()).toContain(text));
				expect(sent().includes("Wider button")).toBe(carries);
			} finally {
				useUiStore.setState({ developerMode });
			}
		},
	);

	it("says a message already queued for the member cannot call in someone else", async () => {
		renderChat(<Chat snapshot={queued} />);
		await userEvent.click(screen.getByRole("button", { name: "Edit queued message" }));
		await typeInLexicalEditor(box(), " @QA");
		await userEvent.click(screen.getByRole("button", { name: "Send message" }));
		await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("already queued for Builder"));
		expect(save).not.toHaveBeenCalled();
		expect(post).not.toHaveBeenCalled();
		expect(box()).toHaveTextContent("queued text @QA");
	});

	it("refuses an edit of a sent message that calls in someone it cannot reach", async () => {
		const edit = vi.fn().mockResolvedValue({ status: "accepted" });
		const items = [
			{ kind: "message", role: "user", turnId: "t1", text: "test this" },
			{ kind: "message", role: "user", turnId: "t2", text: "@QA test this" },
		] as unknown as ConversationSnapshot["items"];
		function Crew({ children }: { children: ReactNode }) {
			const route = useCrewComposerRoute(DEFAULT_CREW, builder, post);
			return <CrewLiveContext.Provider value={crewLiveFixture({ members: DEFAULT_CREW, ...route })}>{children}</CrewLiveContext.Provider>;
		}
		const { result } = renderHook(() => useCrewEdit(edit, items), { wrapper: Crew });
		expect(await result.current("t1", "@QA test this")).toEqual({ status: "not-accepted", reason: "An edit only reaches Builder. Send a new message to reach other members." });
		expect(edit).not.toHaveBeenCalled();
		await result.current("t1", "@Builder test this again", "c1");
		await result.current("t2", "@QA test this too", "c2");
		expect(edit.mock.calls).toEqual([["t1", "@Builder test this again", "c1"], ["t2", "@QA test this too", "c2"]]);
	});
});
