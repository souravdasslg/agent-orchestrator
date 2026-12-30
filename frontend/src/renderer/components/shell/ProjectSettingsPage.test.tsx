// Fork addition (Shell): unit tests for ProjectSettingsPage (section switcher,
// upstream bodies, vocabulary labels, dirty-form flush, save status, Crew rules link,
// and openProjectSettings section handoff).

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useTranslation } from "react-i18next";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	consumeCrewManageTab,
	requestProjectSettingsSection,
	resetProjectSettingsNavForTests,
} from "../../lib/shell/project-settings-nav";
import type { ProjectSettingsSaveState } from "../ProjectSettingsForm";
import { connectTeam, disconnectTeam, stubTeamProgram, TEAM_ADDRESS } from "../../test/team-program";
import { TooltipProvider } from "../ui/tooltip";
import { ProjectSettingsPage } from "./ProjectSettingsPage";

const mocks = vi.hoisted(() => ({
	navigate: vi.fn(),
	workspaces: {
		current: [
			{
				id: "ao-demo",
				name: "ao-demo",
				kind: "local" as const,
				path: "/Work/ao-demo",
				sessions: [],
			},
		],
		isLoading: false,
		error: null as Error | null,
	},
	generalSubmit: vi.fn(),
	lastGeneralSaveState: null as ((state: ProjectSettingsSaveState) => void) | null,
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mocks.navigate,
	useParams: () => ({ projectId: "ao-demo" }),
	useRouter: () => ({
		history: { canGoBack: () => false, back: vi.fn() },
		navigate: mocks.navigate,
		state: { location: { pathname: "/projects/ao-demo/settings" } },
	}),
}));

vi.mock("../../hooks/useWorkspaceQuery", () => ({
	useWorkspaceQuery: () => ({
		data: mocks.workspaces.current,
		isLoading: mocks.workspaces.isLoading,
		error: mocks.workspaces.error,
	}),
	useRemoteProjectQuery: () => ({ data: undefined }),
}));

vi.mock("../../hooks/useCrew", () => ({
	useCrewJobs: () => ({ data: [] }),
	useCrewJobsAvailable: () => true,
	useCrewMembers: () => ({
		data: [
			{ id: "captain", role: "captain", name: "Captain", look: "violet.conductor", description: "", instructions: "", callWhen: [], access: "reads" },
		],
	}),
}));

vi.mock("../../lib/crew/crew-flag", () => ({
	crewEnabled: () => true,
}));

vi.mock("../../hooks/useProjectOrchestratorAction", () => ({
	useProjectOrchestratorAction: () => ({
		projectId: "ao-demo",
		isSpawning: false,
		isProjectRestarting: false,
		isProvisioning: false,
		spawnError: "",
		canCreateAsTui: false,
		openOrchestrator: vi.fn(),
		openNewTask: vi.fn(),
	}),
}));

vi.mock("../ProjectSettingsForm", () => ({
	ProjectSettingsForm: ({
		projectId,
		section,
		onSaveState,
	}: {
		projectId: string;
		section?: string;
		onSaveState?: (state: ProjectSettingsSaveState) => void;
	}) => {
		const { t } = useTranslation();
		mocks.lastGeneralSaveState = onSaveState ?? null;
		return (
			<form
				id="project-settings-form"
				data-testid={`upstream-form-${section}`}
				data-project-id={projectId}
				onSubmit={(event) => {
					event.preventDefault();
					mocks.generalSubmit(section);
					onSaveState?.({ phase: "saved", dirty: false, requestPending: false });
				}}
			>
				{section === "general" ? (
					<div>
						<span>{t("settings.project.defaultBranch")}</span>
						<span>{t("settings.project.sessionPrefix")}</span>
						<span>{t("settings.project.autoReviewToggle")}</span>
						<span>{t("settings.project.workersRequestReviewToggle")}</span>
						<span>{t("settings.project.enableIssueIntake")}</span>
					</div>
				) : (
					<div>
						<span>{t("settings.models.workerRole")}</span>
						<span>{t("settings.models.orchestratorRole")}</span>
					</div>
				)}
			</form>
		);
	},
}));

vi.mock("../ProjectInstructionsSettings", () => ({
	ProjectInstructionsSettings: ({ projectId }: { projectId: string }) => {
		const { t } = useTranslation();
		return (
			<form
				data-testid="upstream-instructions"
				data-project-id={projectId}
				onSubmit={(event) => event.preventDefault()}
			>
				<span>{t("settings.project.workerInstructions")}</span>
				<span>{t("settings.project.orchestratorInstructions")}</span>
			</form>
		);
	},
}));

vi.mock("../ProjectScriptsSettings", () => ({
	ProjectScriptsSettings: ({ projectId }: { projectId: string }) => (
		<form id="project-settings-form" data-testid="upstream-scripts" data-project-id={projectId}>
			Scripts body
		</form>
	),
}));

vi.mock("../ProjectEnvironmentSettings", () => ({
	ProjectEnvironmentSettings: ({ projectId }: { projectId: string }) => {
		const { t } = useTranslation();
		return (
			<form id="project-settings-form" data-testid="upstream-environment" data-project-id={projectId}>
				<span>{t("settings.project.environmentHint")}</span>
			</form>
		);
	},
}));

function renderPage(projectId = "ao-demo") {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={qc}>
			<TooltipProvider>
				<ProjectSettingsPage projectId={projectId} />
			</TooltipProvider>
		</QueryClientProvider>,
	);
}

afterEach(() => {
	cleanup();
	mocks.navigate.mockReset();
	mocks.generalSubmit.mockReset();
	mocks.lastGeneralSaveState = null;
	mocks.workspaces.current = [
		{ id: "ao-demo", name: "ao-demo", kind: "local", path: "/Work/ao-demo", sessions: [] },
	];
	mocks.workspaces.isLoading = false;
	mocks.workspaces.error = null;
	resetProjectSettingsNavForTests();
	disconnectTeam();
	vi.unstubAllGlobals();
});

describe("ProjectSettingsPage", () => {
	it("renders each section's upstream body with Builder HQ vocabulary labels", () => {
		renderPage();

		// General section renders by default with vocabulary overrides.
		expect(screen.getByTestId("shell-project-header")).toBeTruthy();
		expect(screen.getByTestId("upstream-form-general")).toBeTruthy();
		expect(screen.getByText("Start from branch")).toBeTruthy();
		expect(screen.getByText("Branch prefix")).toBeTruthy();
		expect(screen.getByText("Review every pull request")).toBeTruthy();
		expect(screen.getByText("Sessions request a built-in review")).toBeTruthy();
		expect(screen.getByText("Turn issues into sessions")).toBeTruthy();
		expect(screen.getByTestId("project-settings-save-status")).toHaveTextContent("saved · autosaves");

		// Agents section renders agents form + worker/lead rules + Crew rules link.
		fireEvent.click(screen.getByTestId("project-settings-section-agents"));
		expect(screen.getByTestId("upstream-form-agents")).toBeTruthy();
		expect(screen.getByTestId("upstream-instructions")).toBeTruthy();
		expect(screen.getByText("Session agent")).toBeTruthy();
		expect(screen.getByText("Lead")).toBeTruthy();
		expect(screen.getByText("Worker rules")).toBeTruthy();
		expect(screen.getByText("Lead rules")).toBeTruthy();

		// Clicking Crew rules link routes to the Crew tab with Rules requested.
		fireEvent.click(screen.getByTestId("project-settings-crew-rules-link"));
		expect(mocks.navigate).toHaveBeenCalledWith({
			to: "/projects/$projectId/crew/manage",
			params: { projectId: "ao-demo" },
		});
		expect(consumeCrewManageTab("ao-demo")).toBe("rules");

		// Scripts section renders upstream Scripts body.
		fireEvent.click(screen.getByTestId("project-settings-section-scripts"));
		expect(screen.getByTestId("upstream-scripts")).toBeTruthy();
		expect(screen.getByTestId("project-settings-save-status")).toHaveTextContent("saved");

		// Environment section renders upstream Environment body with Builder HQ hint.
		fireEvent.click(screen.getByTestId("project-settings-section-environment"));
		expect(screen.getByTestId("upstream-environment")).toBeTruthy();
		expect(screen.getByText(/Builder HQ does not create or auto-read a \.env file\./)).toBeTruthy();
	});

	it("shows the team program's page for this project, only while a team is connected", async () => {
		stubTeamProgram();
		requestProjectSettingsSection("ao-demo", "team");
		renderPage();
		expect(screen.queryByTestId("project-settings-section-team")).toBeNull();
		expect(screen.getByTestId("upstream-form-general")).toBeTruthy();

		act(() => connectTeam());
		expect(screen.getByTestId("project-settings-section-team")).toBeTruthy();
		expect(await screen.findByTestId("team-frame")).toHaveAttribute("src", `${TEAM_ADDRESS}/ui/project/ao-demo`);
		expect(screen.queryByTestId("project-settings-save-status")).toBeNull();

		act(() => disconnectTeam());
		expect(screen.getByTestId("upstream-form-general")).toBeTruthy();
	});

	it("flushes a dirty form before switching sections and reacts to requested section changes", async () => {
		requestProjectSettingsSection("ao-demo", "agents");
		renderPage();
		expect(screen.getByTestId("upstream-form-agents")).toBeTruthy();

		// Mark form dirty and switch to Scripts: submits first, then switches once saved.
		act(() => {
			mocks.lastGeneralSaveState?.({ phase: "pending", dirty: true, requestPending: false });
		});
		expect(screen.getByTestId("project-settings-save-status")).toHaveTextContent("unsaved changes");

		fireEvent.click(screen.getByTestId("project-settings-section-scripts"));
		expect(mocks.generalSubmit).toHaveBeenCalledWith("agents");
		await waitFor(() => expect(screen.getByTestId("upstream-scripts")).toBeTruthy());

		// Live section requests switch an already-mounted ProjectSettingsPage.
		act(() => {
			requestProjectSettingsSection("ao-demo", "environment");
		});
		expect(screen.getByTestId("upstream-environment")).toBeTruthy();
	});

	it("renders not-found and error states cleanly when workspace is missing", () => {
		mocks.workspaces.current = [];
		renderPage("missing-project");
		expect(screen.getByRole("status")).toHaveTextContent("Project not found.");
	});
});
