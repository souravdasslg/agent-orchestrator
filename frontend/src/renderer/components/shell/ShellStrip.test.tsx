// Fork addition (Shell): unit tests for ShellStrip live status, unified Needs you
// and running counts, command bar trigger, absence of agents figure, and PageTopbar bell swap.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceQueryKey } from "../../hooks/useWorkspaceQuery";
import { CrewClientContext, type CrewClient } from "../../lib/crew/crew-client";
import { ShellProvider, type ShellContextValue } from "../../lib/shell-context";
import { crewJobsQueryKey } from "../../lib/shell/use-needs-you";
import { useUiStore } from "../../stores/ui-store";
import type { CrewJob } from "../../types/crew";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { PageTopbar, PageTopbarSurface } from "../PageTopbar";
import { ShellStrip } from "./ShellStrip";

const state = vi.hoisted(() => ({ shellOn: true, navigate: vi.fn() }));

vi.mock("../../lib/shell/shell-flag", () => ({
	shellEnabled: () => state.shellOn,
}));

vi.mock("@tanstack/react-router", () => ({
	useRouter: () => ({ navigate: state.navigate }),
}));

vi.mock("../NotificationCenter", () => ({
	NotificationCenter: () => (
		<button type="button" data-testid="mock-bell" aria-label="Notifications">
			Bell
		</button>
	),
}));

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
		phase: "running",
		seats: [],
		tasks: [],
		branch: `crew/${overrides.id}`,
		latestSequence: 1,
		createdAt: "2026-12-09T09:00:00Z",
		updatedAt: "2026-12-09T10:00:00Z",
		...overrides,
	};
}

function makeCrewClient(jobsByProject: Record<string, CrewJob[]>): CrewClient {
	return {
		listMembers: vi.fn(async () => []),
		saveMembers: vi.fn(async () => []),
		listAgentFiles: vi.fn(async () => []),
		importMember: vi.fn(async () => []),
		jobs: {
			status: vi.fn(async () => []),
			listJobs: vi.fn(async (projectId) => jobsByProject[projectId] ?? []),
			getRoom: vi.fn(async () => []),
			createJob: vi.fn(),
			approvePlan: vi.fn(),
			post: vi.fn(),
		},
	};
}

function renderStrip(options: {
	workspaces: WorkspaceSummary[];
	crewJobsByProject?: Record<string, CrewJob[]>;
	daemonState?: "ready" | "starting" | "stopped" | "error";
}) {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	qc.setQueryData(workspaceQueryKey, options.workspaces);
	for (const [projectId, jobs] of Object.entries(options.crewJobsByProject ?? {})) {
		qc.setQueryData(crewJobsQueryKey(projectId), jobs);
	}
	const crewClient = makeCrewClient(options.crewJobsByProject ?? {});
	const shellValue = {
		daemonStatus: { state: options.daemonState ?? "ready" },
	} as unknown as ShellContextValue;
	return render(
		<QueryClientProvider client={qc}>
			<CrewClientContext.Provider value={crewClient}>
				<ShellProvider value={shellValue}>
					<ShellStrip />
				</ShellProvider>
			</CrewClientContext.Provider>
		</QueryClientProvider>,
	);
}

describe("ShellStrip", () => {
	beforeEach(() => {
		state.shellOn = true;
		state.navigate.mockReset();
		useUiStore.setState({ isCommandPaletteOpen: false, settingsModal: null });
	});

	afterEach(() => {
		useUiStore.setState({ isCommandPaletteOpen: false, settingsModal: null });
	});

	it("shows live status, unified running and needs-you counts, no agents figure, and renders the bell", async () => {
		const workspaces: WorkspaceSummary[] = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/Work/ao-demo",
				sessions: [
					makeSession({ id: "s-run-1", activity: { state: "active", lastActivityAt: "2026-12-09T10:00:00Z" } }),
					makeSession({ id: "s-seat-run", activity: { state: "active", lastActivityAt: "2026-12-09T10:00:00Z" } }),
					makeSession({ id: "s-ask", status: "needs_input", displayStatus: "Needs input" }),
					makeSession({ id: "s-ci-off", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: false }),
					makeSession({ id: "s-ci-on", status: "ci_failed", displayStatus: "CI failing", autoInjectCI: true }),
					makeSession({ id: "s-changes", status: "changes_requested", displayStatus: "Changes requested" }),
					makeSession({ id: "s-review", kanbanColumn: "needs_review", displayStatus: "Awaiting review" }),
				],
			},
		];
		const crewJobsByProject: Record<string, CrewJob[]> = {
			"ao-demo": [
				makeCrewJob({
					id: "j-run",
					projectId: "ao-demo",
					phase: "running",
					seats: [{ memberId: "builder", sessionId: "s-seat-run", state: "working" }],
				}),
				makeCrewJob({ id: "j-plan", projectId: "ao-demo", phase: "awaiting_approval" }),
			],
		};

		renderStrip({ workspaces, crewJobsByProject, daemonState: "ready" });

		const strip = screen.getByTestId("shell-strip");
		expect(screen.getByTestId("shell-strip-live")).toHaveTextContent("live");
		expect(screen.getByTestId("shell-strip-live")).toHaveAttribute("data-strip-daemon", "ready");
		// 1 running crew session + 1 standalone working session (seat session deduplicated) = 2 running.
		await waitFor(() => {
			expect(screen.getByTestId("shell-strip-running")).toHaveTextContent("sessions 2 running");
		});
		// 1 awaiting crew plan + 1 question + 1 CI auto-fix off + 1 review = 4 needs you.
		expect(screen.getByTestId("shell-strip-needs-you")).toHaveTextContent("needs you 4");
		expect(strip.textContent?.toLowerCase()).not.toContain("agent");
		expect(screen.getByTestId("shell-strip-bell").querySelector('[data-testid="mock-bell"]')).not.toBeNull();

		fireEvent.click(screen.getByTestId("shell-strip-needs-you"));
		expect(state.navigate).toHaveBeenCalledWith({ to: "/needs-you" });
	});

	it("navigates to Needs you when the go-needs-you shortcut is triggered", () => {
		renderStrip({ workspaces: [] });
		const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
		fireEvent.keyDown(window, {
			key: "J",
			code: "KeyJ",
			shiftKey: true,
			metaKey: isMac,
			ctrlKey: !isMac,
		});
		expect(state.navigate).toHaveBeenCalledWith({ to: "/needs-you" });
	});

	it("hides needs you at 0, reflects non-ready daemon states, and opens the command bar on search click", async () => {
		renderStrip({ workspaces: [], daemonState: "starting" });

		expect(screen.getByTestId("shell-strip-live")).toHaveTextContent("starting");
		expect(screen.getByTestId("shell-strip-live")).toHaveAttribute("data-strip-daemon", "starting");
		expect(screen.getByTestId("shell-strip-running")).toHaveTextContent("sessions 0 running");
		expect(screen.queryByTestId("shell-strip-needs-you")).toBeNull();

		fireEvent.click(screen.getByTestId("shell-strip-search"));
		await waitFor(() => {
			expect(useUiStore.getState().isCommandPaletteOpen).toBe(true);
		});
	});

	it("removes the duplicate bell from PageTopbarSurface when shell is enabled and keeps it when shell is off", () => {
		state.shellOn = true;
		const first = render(
			<PageTopbarSurface notifications>
				<PageTopbar />
			</PageTopbarSurface>,
		);
		expect(screen.queryByTestId("mock-bell")).toBeNull();
		first.unmount();

		state.shellOn = false;
		render(
			<PageTopbarSurface notifications>
				<PageTopbar />
			</PageTopbarSurface>,
		);
		expect(screen.getAllByTestId("mock-bell")).toHaveLength(1);
	});
});
