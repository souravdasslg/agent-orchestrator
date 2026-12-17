// Fork addition (Shell). Unit tests for the full-page Search results view:
// sessions, chat lines, file lines, matching projects, highlights, filters,
// keyboard navigation, indexing notices, and empty states.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceQueryKey } from "../../hooks/useWorkspaceQuery";
import { peekSessionSearchReveal, resetSessionSearchReveals } from "../../lib/session-search-reveal";
import { useUiStore } from "../../stores/ui-store";
import { STANDALONE_WORKSPACE_ID, type WorkspaceSession, type WorkspaceSummary } from "../../types/workspace";
import { SearchResultsPage } from "./SearchResultsPage";

const mocks = vi.hoisted(() => ({
	navigate: vi.fn(),
	historyBack: vi.fn(),
	canGoBack: true,
	sessionSearchResponse: {
		coverage: {
			state: "ready" as "ready" | "backfilling" | "unavailable",
			indexedDocs: 20,
			indexedSources: 5,
			pendingSources: 0,
			unavailableSources: 0,
			unsupportedSources: 0,
			unindexedHarnesses: [] as string[],
		},
		group: "session" as const,
		limit: 50,
		offset: 0,
		query: "csv export",
		results: [] as Array<Record<string, unknown>>,
		sort: "relevance" as const,
		total: 0,
	},
	conversationSearchResults: [] as Array<Record<string, unknown>>,
	contentSearchBySession: {} as Record<string, Array<{ path: string; line: number; text: string }>>,
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mocks.navigate,
	useRouter: () => ({
		navigate: mocks.navigate,
		history: {
			canGoBack: () => mocks.canGoBack,
			back: mocks.historyBack,
		},
		state: { location: { pathname: "/search" } },
	}),
}));

vi.mock("../../lib/api-client", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../lib/api-client")>();
	return {
		...actual,
		apiClient: {
			...actual.apiClient,
			GET: vi.fn(async (path: string) => {
				if (path === "/api/v1/conversations/search") {
					return { data: { results: mocks.conversationSearchResults }, error: undefined };
				}
				return { data: { results: [] }, error: undefined };
			}),
		},
	};
});

vi.mock("../../lib/host-clients", () => ({
	clientForSessionHost: () => ({
		GET: vi.fn(async (path: string, init?: { params?: { path?: { sessionId?: string } } }) => {
			if (path === "/api/v1/search/sessions") {
				return { data: mocks.sessionSearchResponse, error: undefined };
			}
			if (path === "/api/v1/search/index-status") {
				return { data: { coverage: mocks.sessionSearchResponse.coverage }, error: undefined };
			}
			if (path === "/api/v1/sessions/{sessionId}/workspace/search/content") {
				const sessionId = init?.params?.path?.sessionId ?? "";
				return { data: { results: mocks.contentSearchBySession[sessionId] ?? [] }, error: undefined };
			}
			return { data: { results: [] }, error: undefined };
		}),
	}),
}));

function makeSession(overrides: Partial<WorkspaceSession> & { id: string }): WorkspaceSession {
	return {
		workspaceId: "ao-demo",
		workspaceName: "ao-demo",
		title: overrides.id,
		provider: "codex",
		kind: "worker",
		mode: "chat",
		status: "working",
		branch: `feat/${overrides.id}`,
		createdAt: "2026-12-17T08:00:00.000Z",
		updatedAt: "2026-12-17T09:50:00.000Z",
		prs: [],
		...overrides,
	};
}

function makeWorkspaces(): WorkspaceSummary[] {
	return [
		{
			id: "ao-demo",
			name: "ao-demo",
			path: "/repos/ao-demo",
			kind: "single_repo",
			sessions: [
				makeSession({
					id: "sess-csv",
					title: "Add CSV export",
					branch: "feat/csv-export",
					provider: "codex",
					status: "working",
					activity: { state: "active", lastActivityAt: "2026-12-17T09:54:00.000Z" },
				}),
				makeSession({
					id: "sess-csv-arch",
					title: "Fix CSV encoding",
					branch: "fix/csv-encoding",
					provider: "claude-code",
					status: "terminated",
					isTerminated: true,
					kanbanColumn: "archive",
					updatedAt: "2026-12-16T09:00:00.000Z",
				}),
			],
		},
		{
			id: "billing-api",
			name: "billing-api",
			path: "/repos/billing-api",
			kind: "single_repo",
			sessions: [
				makeSession({
					id: "sess-invoices",
					workspaceId: "billing-api",
					workspaceName: "billing-api",
					title: "CSV export for invoices",
					provider: "claude-code",
					status: "merged",
					prs: [
						{
							number: 84,
							url: "https://github.com/org/billing-api/pull/84",
							state: "merged",
							ci: "passing",
							review: "approved",
							mergeability: "clean",
							reviewComments: false,
							updatedAt: "2026-12-14T09:00:00.000Z",
						},
					],
					updatedAt: "2026-12-14T09:00:00.000Z",
				}),
			],
		},
		{
			id: STANDALONE_WORKSPACE_ID,
			name: "Quick sessions",
			path: "",
			kind: "standalone",
			standaloneAgent: true,
			sessions: [],
		},
	];
}

function renderSearchPage(query?: string, workspaces: WorkspaceSummary[] = makeWorkspaces()) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
	});
	client.setQueryData(workspaceQueryKey, workspaces);
	return render(
		<QueryClientProvider client={client}>
			<SearchResultsPage query={query} />
		</QueryClientProvider>,
	);
}

describe("SearchResultsPage", () => {
	beforeEach(() => {
		mocks.navigate.mockReset();
		mocks.historyBack.mockReset();
		mocks.canGoBack = true;
		resetSessionSearchReveals();
		useUiStore.setState({
			workspaceFileOpenRequest: null,
			chatMessageFocusRequest: null,
			isCommandPaletteOpen: false,
			settingsModal: null,
			archiveModal: null,
		});
		mocks.sessionSearchResponse = {
			coverage: {
				state: "ready",
				indexedDocs: 20,
				indexedSources: 5,
				pendingSources: 0,
				unavailableSources: 0,
				unsupportedSources: 0,
				unindexedHarnesses: [],
			},
			group: "session",
			limit: 50,
			offset: 0,
			query: "csv export",
			results: [
				{
					sessionId: "sess-csv",
					projectId: "ao-demo",
					projectName: "ao-demo",
					sessionName: "Add CSV export",
					harness: "codex",
					kind: "user",
					messageId: "msg-u1",
					seq: 1,
					rank: 1,
					createdAt: "2026-12-17T09:54:00.000Z",
					snippet: "…make the CSV export stream rows so big tables don't stall the page.",
					highlights: [{ start: 10, end: 20 }],
				},
				{
					sessionId: "sess-invoices",
					projectId: "billing-api",
					projectName: "billing-api",
					sessionName: "CSV export for invoices",
					harness: "claude-code",
					kind: "assistant",
					messageId: "msg-a2",
					seq: 4,
					rank: 2,
					createdAt: "2026-12-14T09:00:00.000Z",
					snippet: "The invoice CSV export now includes tax lines and the currency code.",
					highlights: [{ start: 12, end: 22 }],
				},
			],
			sort: "relevance",
			total: 2,
		};
		mocks.conversationSearchResults = [
			{
				messageId: "msg-conv-1",
				projectId: "ao-demo",
				sessionId: "sess-csv",
				title: "Add CSV export",
				text: "I'll put the \x02CSV export\x03 behind the Export menu.",
			},
		];
		mocks.contentSearchBySession = {
			"sess-csv": [
				{
					path: "src/export/csv.ts",
					line: 42,
					text: "export async function* \x02csvExport\x03(rows: AsyncIterable<Row>) {",
				},
			],
		};
	});

	it("renders grouped sessions, chats, and file hits with highlighted marks and accurate counts", async () => {
		renderSearchPage("csv export");

		await waitFor(() => expect(screen.getByTestId("search-tab-files")).toHaveTextContent("1"));
		expect(screen.getByTestId("search-tab-sessions")).toHaveTextContent("2");
		expect(screen.getByTestId("search-tab-chats")).toHaveTextContent("3");
		expect(screen.getByTestId("search-tab-all")).toHaveTextContent("6");
		expect(screen.getByTestId("search-results-readout")).toHaveTextContent("6 results · 2 projects");

		const marks = document.querySelectorAll('[data-bhq-search-mark="true"]');
		expect(marks.length).toBeGreaterThanOrEqual(4);

		// Filter to In files only.
		fireEvent.click(screen.getByTestId("search-tab-files"));
		expect(document.querySelector('[data-search-section="files"]')).toBeInTheDocument();
		expect(document.querySelector('[data-search-section="sessions"]')).not.toBeInTheDocument();
		expect(document.querySelector('[data-search-section="chats"]')).not.toBeInTheDocument();
	});

	it("includes matching projects when the query matches a project name", async () => {
		mocks.sessionSearchResponse.results = [];
		mocks.conversationSearchResults = [];
		mocks.contentSearchBySession = {};
		renderSearchPage("billing");

		await waitFor(() => expect(screen.getByTestId("search-tab-projects")).toHaveTextContent("1"));
		const projectRow = document.querySelector('[data-search-row="project:billing-api"]') as HTMLElement;
		expect(projectRow).toBeInTheDocument();
		expect(projectRow).toHaveTextContent("billing-api");
		expect(projectRow.querySelector('[data-bhq-search-mark="true"]')).toHaveTextContent("billing");

		fireEvent.click(projectRow);
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId",
			params: { projectId: "billing-api" },
		});
	});

	it("opens chat hits with reveal target and file hits with workspace file line target", async () => {
		renderSearchPage("csv export");

		await waitFor(() => expect(document.querySelector('[data-search-section="files"]')).toBeInTheDocument());

		// Click session-search chat hit -> sets reveal target and navigates to session.
		const chatSection = document.querySelector('[data-search-section="chats"]') as HTMLElement;
		const userHitButton = within(chatSection).getByText("You").closest("button") as HTMLElement;
		fireEvent.click(userHitButton);
		expect(peekSessionSearchReveal("sess-csv")).toEqual(
			expect.objectContaining({ messageId: "msg-u1", text: "CSV export" }),
		);
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/sessions/$sessionId",
			params: { projectId: "ao-demo", sessionId: "sess-csv" },
		});

		// Click file hit -> requests workspace file open at line 42 and navigates to session.
		mocks.navigate.mockClear();
		const fileRow = document.querySelector('[data-search-section="files"] button') as HTMLElement;
		fireEvent.click(fileRow);
		expect(useUiStore.getState().workspaceFileOpenRequest).toEqual(
			expect.objectContaining({ sessionId: "sess-csv", path: "src/export/csv.ts", line: 42 }),
		);
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/sessions/$sessionId",
			params: { projectId: "ao-demo", sessionId: "sess-csv" },
		});
	});

	it("shows indexing backfilling notice and empty-results state cleanly", async () => {
		mocks.sessionSearchResponse = {
			...mocks.sessionSearchResponse,
			coverage: {
				...mocks.sessionSearchResponse.coverage,
				state: "backfilling",
				pendingSources: 4,
			},
			results: [],
			total: 0,
		};
		mocks.conversationSearchResults = [];
		mocks.contentSearchBySession = {};

		renderSearchPage("zzzz-no-match");

		expect(await screen.findByTestId("search-index-status")).toBeInTheDocument();
		expect(await screen.findByTestId("search-empty-results")).toHaveTextContent("No results for “zzzz-no-match”");
	});

	it("supports arrow navigation, Enter to open, and Escape back", async () => {
		const user = userEvent.setup();
		renderSearchPage("csv export");

		await waitFor(() => expect(document.querySelector('[data-search-section="files"]')).toBeInTheDocument());

		const rows = Array.from(document.querySelectorAll<HTMLElement>("[data-search-row]"));
		expect(rows[0]).toHaveAttribute("data-active", "true");

		fireEvent.keyDown(window, { key: "ArrowDown" });
		expect(rows[1]).toHaveAttribute("data-active", "true");

		fireEvent.keyDown(window, { key: "Enter" });
		expect(mocks.navigate).toHaveBeenCalledTimes(1);

		// Escape from the search input also returns back cleanly.
		await user.click(screen.getByTestId("search-results-input"));
		await user.keyboard("{Escape}");
		expect(mocks.historyBack).toHaveBeenCalledTimes(1);
	});

	it("preserves trailing spaces while typing multi-word queries across route echoes", async () => {
		const user = userEvent.setup();
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
		});
		client.setQueryData(workspaceQueryKey, makeWorkspaces());
		const view = render(
			<QueryClientProvider client={client}>
				<SearchResultsPage query="" />
			</QueryClientProvider>,
		);

		const input = screen.getByTestId("search-results-input");
		await user.type(input, "csv ");
		// Simulate the router echoing back the trimmed ?q=csv param.
		view.rerender(
			<QueryClientProvider client={client}>
				<SearchResultsPage query="csv" />
			</QueryClientProvider>,
		);
		expect(input).toHaveValue("csv ");
	});
});
