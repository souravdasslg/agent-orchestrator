// Fork addition (Shell). Unit tests for Bridge Automations page: readout,
// filters, inline switch, Run now from row and menu, templates, Esc, and
// General Remote access link preservation.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Automation } from "../../hooks/useAutomations";
import { useUiStore } from "../../stores/ui-store";
import { TooltipProvider } from "../ui/tooltip";
import { ShellAutomationsPage } from "./ShellAutomationsPage";

const mocks = vi.hoisted(() => ({
	automations: [] as Automation[],
	runs: [] as Array<Record<string, unknown>>,
	workspaces: [{ id: "ao-demo", name: "ao-demo", path: "/repos/ao-demo", sessions: [] }] as Array<Record<string, unknown>>,
	update: vi.fn(),
	runNow: vi.fn(),
	create: vi.fn(),
	remove: vi.fn(),
	routerBack: vi.fn(),
	routerNavigate: vi.fn(),
	hideMobile: true,
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mocks.routerNavigate,
	useRouter: () => ({
		history: {
			canGoBack: () => true,
			back: mocks.routerBack,
		},
		navigate: mocks.routerNavigate,
		state: { location: { pathname: "/automations" } },
	}),
}));

vi.mock("../../lib/shell/shell-flags", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../lib/shell/shell-flags")>()),
	forkHidesMobile: () => mocks.hideMobile,
}));

vi.mock("../settings/ConnectMobileContent", async (importOriginal) => ({
	...(await importOriginal<typeof import("../settings/ConnectMobileContent")>()),
	fetchMobileStatus: async () => ({ endpoints: [] }),
}));

vi.mock("../../hooks/useWorkspaceQuery", () => ({
	useWorkspaceQuery: () => ({ data: mocks.workspaces }),
	useCloudProjectsQuery: () => ({ data: [] }),
}));

vi.mock("../../hooks/useAgentReadinessQuery", () => ({
	useAgentReadinessQuery: () => ({
		data: {
			agents: [
				{
					id: "claude-code",
					label: "Claude Code",
					installation: { state: "installed", freshness: "fresh" },
					authentication: { state: "authorized", freshness: "fresh" },
					effectiveReadiness: "ready",
					usageCount: 1,
					lastUsedAt: null,
				},
			],
		},
	}),
}));

vi.mock("../../hooks/useProjectDefaultWorker", () => ({
	useProjectWorkerDefaults: () => ({ loaded: true, harness: "claude-code", agentConfig: {}, worker: { agent: "claude-code", agentConfig: {} } }),
}));

vi.mock("../../hooks/useAgentModelsQuery", () => ({
	agentModelsQueryOptions: () => ({
		queryKey: ["agent-models"],
		queryFn: async () => ({ models: [], allowCustom: false, customModelEntry: "none", selectionMode: "catalog" }),
		enabled: false,
	}),
}));

vi.mock("../../hooks/useAutomations", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../hooks/useAutomations")>()),
	useAutomations: () => ({ data: mocks.automations, isLoading: false, error: null }),
	useCreateAutomation: () => ({ mutateAsync: mocks.create, isPending: false, error: null }),
	useUpdateAutomation: () => ({ mutateAsync: mocks.update, isPending: false, error: null }),
	useDeleteAutomation: () => ({ mutate: mocks.remove, isPending: false, error: null }),
	useRunAutomation: () => ({ mutateAsync: mocks.runNow, isPending: false }),
	useAutomationRuns: () => ({ data: mocks.runs, isLoading: false, error: null }),
}));

function makeAutomation(overrides: Partial<Automation> & { id: string; displayName: string }): Automation {
	return {
		projectId: "ao-demo",
		prompt: "Review open pull requests and leave notes",
		harness: "claude-code",
		timezone: "UTC",
		rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0;BYSECOND=0",
		trigger: "schedule",
		enabled: true,
		continueSession: false,
		createdAt: "2026-12-01T09:00:00Z",
		updatedAt: "2026-12-10T09:00:00Z",
		nextRunAt: "2026-12-18T09:00:00Z",
		...overrides,
	} as Automation;
}

function renderPage() {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={qc}>
			<TooltipProvider>
				<ShellAutomationsPage />
			</TooltipProvider>
		</QueryClientProvider>,
	);
}

describe("ShellAutomationsPage", () => {
	beforeEach(() => {
		mocks.update.mockReset().mockResolvedValue(undefined);
		mocks.runNow.mockReset().mockResolvedValue(undefined);
		mocks.create.mockReset().mockResolvedValue(undefined);
		mocks.remove.mockReset();
		mocks.routerBack.mockReset();
		mocks.routerNavigate.mockReset();
		mocks.hideMobile = true;
		mocks.runs = [];
		mocks.automations = [
			makeAutomation({
				id: "auto-1",
				displayName: "Daily PR review",
				enabled: true,
			}),
			makeAutomation({
				id: "auto-2",
				displayName: "Bump dependencies",
				prompt: "Update minor versions and run tests",
				enabled: false,
				nextRunAt: undefined,
			}),
		];
	});

	it("renders summary readout, status filters, inline switch toggle, Run now, and starter templates", async () => {
		const user = userEvent.setup();
		renderPage();

		expect(screen.getByTestId("automations-readout")).toHaveTextContent("1 enabled · 1 paused");
		expect(screen.getAllByTestId("automation-row")).toHaveLength(2);
		expect(screen.getByTestId("automations-templates")).toHaveTextContent("PR review inbox");

		// Inline switch toggles enabled state.
		await user.click(screen.getByRole("switch", { name: "Disable Daily PR review" }));
		expect(mocks.update).toHaveBeenCalledWith({ id: "auto-1", body: { enabled: false } });

		// Run now from the row button works.
		await user.click(screen.getByTestId("automation-run-now-auto-1"));
		expect(mocks.runNow).toHaveBeenCalledWith("auto-1");

		// Run now is also in the row actions menu (not hover-only).
		await user.click(screen.getByRole("button", { name: "Automation actions for Daily PR review" }));
		await user.click(await screen.findByRole("menuitem", { name: "Run now" }));
		expect(mocks.runNow).toHaveBeenCalledTimes(2);

		// Status filter narrows rows cleanly.
		await user.click(screen.getByRole("button", { name: /Paused/ }));
		expect(screen.getAllByTestId("automation-row")).toHaveLength(1);
		expect(screen.getByText("Bump dependencies")).toBeInTheDocument();
	});

	it("closes details on first Esc, navigates back on second Esc, and routes webhook Remote access link to General", async () => {
		const user = userEvent.setup();
		const openGlobalSettings = vi.fn();
		const prevOpen = useUiStore.getState().openGlobalSettings;
		useUiStore.setState({ openGlobalSettings });
		mocks.automations = [
			makeAutomation({
				id: "auto-hook",
				displayName: "Issue webhook",
				trigger: "call",
				hookKey: "hk_test",
				nextRunAt: undefined,
			}),
		];
		try {
			renderPage();

			await user.click(screen.getByRole("button", { name: /^Issue webhook/ }));
			const details = await screen.findByRole("complementary", { name: "Issue webhook" });
			const remoteBtn = await within(details).findByRole("button", { name: "Set up" });
			await user.click(remoteBtn);
			expect(openGlobalSettings).toHaveBeenCalledWith("general", { preserveProject: true });

			// First Esc closes the details drawer instead of leaving the page.
			fireEvent.keyDown(window, { key: "Escape" });
			await waitFor(() => {
				expect(screen.queryByRole("complementary", { name: "Issue webhook" })).not.toBeInTheDocument();
			});
			expect(mocks.routerBack).not.toHaveBeenCalled();

			// Second Esc navigates back.
			fireEvent.keyDown(window, { key: "Escape" });
			expect(mocks.routerBack).toHaveBeenCalledOnce();
		} finally {
			useUiStore.setState({ openGlobalSettings: prevOpen });
		}
	});
});
