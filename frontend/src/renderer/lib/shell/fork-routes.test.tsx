import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ArchivePage } from "../../components/shell/ArchivePage";
import { NeedsYouPage } from "../../components/shell/NeedsYouPage";
import { ProjectSettingsPage } from "../../components/shell/ProjectSettingsPage";
import { SearchResultsPage } from "../../components/shell/SearchResultsPage";
import { STANDALONE_WORKSPACE_ID, type WorkspaceSummary } from "../../types/workspace";
import {
	isForkNavigateTarget,
	projectTabNavigateTarget,
	validateArchiveRouteParams,
	validateSearchRouteParams,
	type ForkNavigateTarget,
} from "./fork-routes";

const mockWorkspaces = vi.fn<() => { data?: WorkspaceSummary[]; isLoading: boolean; error: unknown }>(() => ({
	data: [
		{
			id: "ao-demo",
			name: "ao-demo",
			path: "/projects/ao-demo",
			sessions: [],
		} as unknown as WorkspaceSummary,
	],
	isLoading: false,
	error: null,
}));

vi.mock("../../hooks/useWorkspaceQuery", () => ({
	useWorkspaceQuery: () => mockWorkspaces(),
}));

function renderWithQuery(ui: ReactNode) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("fork route validators and navigation targets", () => {
	it("parses search route query parameters", () => {
		expect(validateSearchRouteParams({ q: "login redirect" })).toEqual({ q: "login redirect" });
		expect(validateSearchRouteParams({ q: "" })).toEqual({ q: undefined });
		expect(validateSearchRouteParams({ q: 42 })).toEqual({ q: undefined });
		expect(validateSearchRouteParams({})).toEqual({ q: undefined });
	});

	it("parses archive route project filter parameters", () => {
		expect(validateArchiveRouteParams({ project: "ao-demo" })).toEqual({ project: "ao-demo" });
		expect(validateArchiveRouteParams({ project: STANDALONE_WORKSPACE_ID })).toEqual({ project: STANDALONE_WORKSPACE_ID });
		expect(validateArchiveRouteParams({ project: "" })).toEqual({ project: undefined });
		expect(validateArchiveRouteParams({ project: 123 })).toEqual({ project: undefined });
		expect(validateArchiveRouteParams({})).toEqual({ project: undefined });
	});

	it("maps every project tab shortcut to its route target", () => {
		expect(projectTabNavigateTarget("project-tab-board", "ao-demo")).toEqual({
			to: "/projects/$projectId",
			params: { projectId: "ao-demo" },
		});
		expect(projectTabNavigateTarget("project-tab-map", "ao-demo")).toEqual({
			to: "/projects/$projectId/map",
			params: { projectId: "ao-demo" },
		});
		expect(projectTabNavigateTarget("project-tab-studio", "ao-demo")).toEqual({
			to: "/projects/$projectId/studio",
			params: { projectId: "ao-demo" },
		});
		expect(projectTabNavigateTarget("project-tab-crew", "ao-demo")).toEqual({
			to: "/projects/$projectId/crew/manage",
			params: { projectId: "ao-demo" },
		});
		expect(projectTabNavigateTarget("project-tab-settings", "ao-demo")).toEqual({
			to: "/projects/$projectId/settings",
			params: { projectId: "ao-demo" },
		});
	});

	it("distinguishes fork NavigateTarget routes from upstream ones", () => {
		const forkTargets: ForkNavigateTarget[] = [
			{ to: "/needs-you" },
			{ to: "/plans" },
			{ to: "/pull-requests" },
			{ to: "/archive", search: { project: "ao-demo" } },
			{ to: "/search", search: { q: "login" } },
			{ to: "/projects/$projectId/map", params: { projectId: "ao-demo" } },
			{ to: "/projects/$projectId/studio", params: { projectId: "ao-demo" } },
			{ to: "/projects/$projectId/crew", params: { projectId: "ao-demo" } },
			{ to: "/projects/$projectId/crew/manage", params: { projectId: "ao-demo" } },
		];
		for (const target of forkTargets) {
			expect(isForkNavigateTarget(target), target.to).toBe(true);
		}
		expect(isForkNavigateTarget({ to: "/" })).toBe(false);
		expect(isForkNavigateTarget({ to: "/settings" })).toBe(false);
		expect(isForkNavigateTarget({ to: "/projects/$projectId", params: { projectId: "ao-demo" } })).toBe(false);
	});
});

describe("shell route placeholder views", () => {
	it("renders Needs you placeholder", () => {
		render(<NeedsYouPage />);
		expect(screen.getByTestId("shell-needs-you")).toBeInTheDocument();
		expect(screen.getByRole("heading", { name: "Needs you" })).toBeInTheDocument();
	});

	it("renders Archive placeholder for all projects, a single project, and Quick sessions", () => {
		const { rerender } = renderWithQuery(<ArchivePage />);
		expect(screen.getByTestId("shell-archive")).toHaveAttribute("data-archive-project", "");
		expect(screen.getByText("Filtered to All projects")).toBeInTheDocument();

		rerender(
			<QueryClientProvider client={new QueryClient()}>
				<ArchivePage projectId="ao-demo" />
			</QueryClientProvider>,
		);
		expect(screen.getByTestId("shell-archive")).toHaveAttribute("data-archive-project", "ao-demo");
		expect(screen.getByText("Filtered to ao-demo")).toBeInTheDocument();

		rerender(
			<QueryClientProvider client={new QueryClient()}>
				<ArchivePage projectId={STANDALONE_WORKSPACE_ID} />
			</QueryClientProvider>,
		);
		expect(screen.getByTestId("shell-archive")).toHaveAttribute("data-archive-project", STANDALONE_WORKSPACE_ID);
		expect(screen.getByText("Filtered to Quick sessions")).toBeInTheDocument();
	});

	it("renders Search results placeholder with and without a query", () => {
		const { rerender } = render(<SearchResultsPage />);
		expect(screen.getByTestId("shell-search")).toHaveAttribute("data-search-query", "");
		expect(screen.getByRole("heading", { name: "Search results" })).toBeInTheDocument();

		rerender(<SearchResultsPage query="login" />);
		expect(screen.getByTestId("shell-search")).toHaveAttribute("data-search-query", "login");
		expect(screen.getByText("Results for login")).toBeInTheDocument();
	});

	it("renders Project settings placeholder for an existing project and missing project", () => {
		renderWithQuery(<ProjectSettingsPage projectId="ao-demo" />);
		expect(screen.getByTestId("shell-project-settings")).toHaveAttribute("data-project-id", "ao-demo");
		expect(screen.getByRole("heading", { name: "ao-demo" })).toBeInTheDocument();

		renderWithQuery(<ProjectSettingsPage projectId="missing-project" />);
		expect(screen.getByRole("status")).toHaveTextContent("Project not found.");
	});
});
