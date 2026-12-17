// Fork addition (Shell): unit tests for shell-gated TrayRuntime, OS dock badge,
// and attention-shortcut navigation backed by the unified Needs you selector.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CrewClientContext, type CrewClient } from "../../lib/crew/crew-client";
import { encodeCrewTraySessionId } from "../../lib/shell/needs-you";
import { navigateNeedsYou } from "../../lib/shell/needs-you-nav";
import { crewJobsQueryKey } from "../../lib/shell/use-needs-you";
import { useUiStore } from "../../stores/ui-store";
import type { CrewJob } from "../../types/crew";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";

const h = vi.hoisted(() => ({
	shellOn: true,
	workspaces: [] as WorkspaceSummary[],
	jobsByProject: {} as Record<string, CrewJob[]>,
	setAttentionState: vi.fn(),
	setBadge: vi.fn(),
	navigate: vi.fn(),
	navigateToSession: vi.fn(),
	openSessionListener: null as null | ((target: { projectId: string; sessionId: string }) => void),
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => h.navigate,
	useParams: () => ({}),
}));

vi.mock("../../lib/shell/shell-flag", () => ({
	shellEnabled: () => h.shellOn,
}));

vi.mock("../../hooks/useWorkspaceQuery", () => ({
	useWorkspaceQuery: () => ({ data: h.workspaces, isSuccess: true, isError: false }),
	useWorkspaceTraySessions: () => ({
		data: [{ projectId: "upstream", projectName: "upstream", sessionId: "up-1", title: "Upstream", zone: "merge" as const }],
	}),
	workspaceQueryKey: ["workspaces"],
}));

vi.mock("../../lib/navigate-to-session", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../lib/navigate-to-session")>();
	return {
		...actual,
		useNavigateToSession: () => h.navigateToSession,
	};
});

vi.mock("../../lib/bridge", () => ({
	aoBridge: {
		tray: {
			setAttentionState: h.setAttentionState,
			onOpenSession: (listener: (target: { projectId: string; sessionId: string }) => void) => {
				h.openSessionListener = listener;
				return () => {
					h.openSessionListener = null;
				};
			},
		},
		notifications: {
			setBadge: h.setBadge,
		},
	},
}));

import { TrayRuntime } from "../TrayRuntime";
import { ShellDockBadgeRuntime } from "./ShellDockBadgeRuntime";

function makeSession(overrides: Partial<WorkspaceSession> & { id: string }): WorkspaceSession {
	return {
		workspaceId: "ao-demo",
		workspaceName: "ao-demo",
		title: overrides.id,
		provider: "codex",
		kind: "worker",
		status: "idle",
		branch: `feat/${overrides.id}`,
		createdAt: "2026-12-09T09:00:00Z",
		updatedAt: "2026-12-09T10:00:00Z",
		prs: [],
		...overrides,
	};
}

function makeCrewJob(overrides: Partial<CrewJob> & { id: string; projectId: string }): CrewJob {
	return {
		title: overrides.id,
		input: { text: "task", links: [] },
		phase: "awaiting_approval",
		seats: [],
		tasks: [],
		branch: `crew/${overrides.id}`,
		latestSequence: 1,
		createdAt: "2026-12-09T09:00:00Z",
		updatedAt: "2026-12-09T10:05:00Z",
		...overrides,
	};
}

function makeFakeCrewClient(): CrewClient {
	return {
		liveEvents: true,
		listMembers: async () => [],
		saveMembers: async (_p, members) => members,
		listAgentFiles: async () => [],
		importMember: async () => [],
		jobs: {
			status: async () => [],
			listJobs: async (projectId) => h.jobsByProject[projectId] ?? [],
			getRoom: async () => [],
			createJob: async () => {
				throw new Error("unused");
			},
			approvePlan: async () => {
				throw new Error("unused");
			},
			post: async () => {
				throw new Error("unused");
			},
		},
	};
}

function sampleWorkspaces(): WorkspaceSummary[] {
	return [
		{
			id: "ao-demo",
			name: "ao-demo",
			path: "/repos/ao-demo",
			sessions: [
				makeSession({ id: "s-ask", title: "Confirm API shape", status: "needs_input", displayStatus: "Needs input", updatedAt: "2026-12-09T10:04:00Z" }),
				makeSession({ id: "s-ci-off", title: "Lint failing", displayStatus: "CI failing", autoInjectCI: false, updatedAt: "2026-12-09T10:03:00Z" }),
				makeSession({ id: "s-ci-on", title: "Auto-fixing CI", displayStatus: "CI failing", autoInjectCI: true, updatedAt: "2026-12-09T10:03:00Z" }),
				makeSession({ id: "s-conf-idle", title: "Conflict needs rebase", displayStatus: "Merge conflicts", activity: { state: "idle", lastActivityAt: "2026-12-09T10:02:00Z" }, updatedAt: "2026-12-09T10:02:00Z" }),
				makeSession({ id: "s-conf-busy", title: "Agent rebasing", displayStatus: "Merge conflicts", activity: { state: "active", lastActivityAt: "2026-12-09T10:02:00Z" } }),
				makeSession({ id: "s-changes", title: "Address review", displayStatus: "Changes requested", kanbanColumn: "needs_review" }),
				makeSession({ id: "s-approved", title: "Ready to merge", status: "mergeable", displayStatus: "Mergeable", kanbanColumn: "ready" }),
				makeSession({ id: "s-review", title: "Waiting for review", kanbanColumn: "needs_review", displayStatus: "Awaiting review", updatedAt: "2026-12-09T10:01:00Z" }),
			],
		},
	];
}

function renderWithProviders(ui: React.ReactElement, queryClient?: QueryClient) {
	const qc = queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={qc}>
			<CrewClientContext.Provider value={makeFakeCrewClient()}>{ui}</CrewClientContext.Provider>
		</QueryClientProvider>,
	);
}

beforeEach(() => {
	h.shellOn = true;
	h.workspaces = sampleWorkspaces();
	h.jobsByProject = {
		"ao-demo": [makeCrewJob({ id: "job-plan", projectId: "ao-demo", title: "Dark mode plan" })],
	};
	h.setAttentionState.mockReset();
	h.setBadge.mockReset();
	h.navigate.mockReset();
	h.navigateToSession.mockReset();
	h.openSessionListener = null;
	useUiStore.setState({ settingsModal: null, globalToast: null });
});

afterEach(() => {
	useUiStore.setState({ settingsModal: null, globalToast: null });
});

describe("TrayRuntime with shell flag", () => {
	it("pushes unified Needs you entries (including crew plans and excluding approved/changes-requested) when shell is enabled", async () => {
		renderWithProviders(<TrayRuntime />);

		await waitFor(() => {
			expect(h.setAttentionState).toHaveBeenLastCalledWith({
				sessions: [
					{ projectId: "ao-demo", projectName: "ao-demo", sessionId: encodeCrewTraySessionId("job-plan"), title: "Dark mode plan", zone: "action" },
					{ projectId: "ao-demo", projectName: "ao-demo", sessionId: "s-ask", title: "Confirm API shape", zone: "action" },
					{ projectId: "ao-demo", projectName: "ao-demo", sessionId: "s-ci-off", title: "Lint failing", zone: "action" },
					{ projectId: "ao-demo", projectName: "ao-demo", sessionId: "s-conf-idle", title: "Conflict needs rebase", zone: "action" },
					{ projectId: "ao-demo", projectName: "ao-demo", sessionId: "s-review", title: "Waiting for review", zone: "action" },
				],
			});
		});

		act(() => h.openSessionListener?.({ projectId: "ao-demo", sessionId: "s-ask" }));
		expect(h.navigateToSession).toHaveBeenCalledWith("ao-demo", "s-ask");

		act(() => h.openSessionListener?.({ projectId: "ao-demo", sessionId: encodeCrewTraySessionId("job-plan") }));
		expect(h.navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew",
			params: { projectId: "ao-demo" },
			search: { job: "job-plan" },
		});
	});

	it("preserves upstream tray behavior when shell is disabled", () => {
		h.shellOn = false;
		renderWithProviders(<TrayRuntime />);

		expect(h.setAttentionState).toHaveBeenLastCalledWith({
			sessions: [{ projectId: "upstream", projectName: "upstream", sessionId: "up-1", title: "Upstream", zone: "merge" }],
		});
	});
});

describe("ShellDockBadgeRuntime", () => {
	it("sets the OS dock badge to the unified Needs you count", async () => {
		renderWithProviders(<ShellDockBadgeRuntime />);

		await waitFor(() => {
			expect(h.setBadge).toHaveBeenLastCalledWith(5);
		});
	});
});

describe("navigateNeedsYou", () => {
	it("steps through Needs you crew plans and sessions and skips excluded sessions", () => {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		qc.setQueryData(crewJobsQueryKey("ao-demo"), h.jobsByProject["ao-demo"]);

		const ok1 = navigateNeedsYou(1, {
			workspaces: h.workspaces,
			queryClient: qc,
			router: { state: { location: { search: {}, searchStr: "" } } } as never,
			routeParams: {},
			navigate: h.navigate,
			noItemsMessage: "No sessions need attention",
		});
		expect(ok1).toBe(true);
		expect(h.navigate).toHaveBeenLastCalledWith({
			to: "/projects/$projectId/crew",
			params: { projectId: "ao-demo" },
			search: { job: "job-plan" },
		});

		const ok2 = navigateNeedsYou(1, {
			workspaces: h.workspaces,
			queryClient: qc,
			router: { state: { location: { search: { job: "job-plan" }, searchStr: "?job=job-plan" } } } as never,
			routeParams: { projectId: "ao-demo" },
			navigate: h.navigate,
			noItemsMessage: "No sessions need attention",
		});
		expect(ok2).toBe(true);
		expect(h.navigate).toHaveBeenLastCalledWith({
			to: "/projects/$projectId/sessions/$sessionId",
			params: { projectId: "ao-demo", sessionId: "s-ask" },
		});
	});

	it("shows a toast when only excluded sessions exist and yields when global settings are open", () => {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const excludedOnly: WorkspaceSummary[] = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/repos/ao-demo",
				sessions: [
					makeSession({ id: "s-approved", status: "approved", displayStatus: "Approved", kanbanColumn: "ready" }),
					makeSession({ id: "s-changes", displayStatus: "Changes requested", kanbanColumn: "needs_review" }),
				],
			},
		];

		expect(
			navigateNeedsYou(1, {
				workspaces: excludedOnly,
				queryClient: qc,
				router: { state: { location: { search: {}, searchStr: "" } } } as never,
				routeParams: {},
				navigate: h.navigate,
				noItemsMessage: "No sessions need attention",
			}),
		).toBe(false);
		expect(h.navigate).not.toHaveBeenCalled();
		expect(useUiStore.getState().globalToast?.title).toBe("No sessions need attention");

		useUiStore.setState({ settingsModal: { scope: "global", section: "general" }, globalToast: null });
		expect(
			navigateNeedsYou(1, {
				workspaces: h.workspaces,
				queryClient: qc,
				router: { state: { location: { search: {}, searchStr: "" } } } as never,
				routeParams: {},
				navigate: h.navigate,
				noItemsMessage: "No sessions need attention",
			}),
		).toBe(false);
		expect(h.navigate).not.toHaveBeenCalled();
	});
});
