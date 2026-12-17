// Fork addition (Shell). Unit tests for Bridge Artifacts page: Recently opened
// and Library sections, Cloud Share hidden, gallery/list toggle, search, and Esc.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SHARED_WITH_ME_GROUP_ID, type ArtifactGroup, type ArtifactRow } from "../../lib/artifacts";
import { useArtifactsViewStore } from "../../stores/artifacts-view-store";
import type { WorkspaceSummary } from "../../types/workspace";
import { TooltipProvider } from "../ui/tooltip";
import { ShellArtifactsPage } from "./ShellArtifactsPage";

const mocks = vi.hoisted(() => ({
	groups: [] as ArtifactGroup[],
	workspaces: [{ id: "ao-demo", name: "ao-demo", path: "/repos/ao-demo", sessions: [] }] as WorkspaceSummary[],
	create: vi.fn(),
	navigateToSession: vi.fn(),
	routerBack: vi.fn(),
	routerNavigate: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mocks.routerNavigate,
	useRouter: () => ({
		history: {
			canGoBack: () => true,
			back: mocks.routerBack,
		},
		navigate: mocks.routerNavigate,
		state: { location: { pathname: "/artifacts" } },
	}),
}));

vi.mock("../../hooks/useAllArtifacts", () => ({
	useAllArtifacts: () => ({
		groups: mocks.groups,
		pending: false,
		workspaceQuery: { isLoading: false, error: null },
		workspaces: mocks.workspaces,
		remote: { data: [], failedHostIds: [], pendingHostIds: [], refetch: vi.fn() },
		remoteHosts: [],
		hostLabels: new Map(),
		sharedQuery: { isError: false, refetch: vi.fn() },
		cloudArtifacts: false,
	}),
}));

vi.mock("../../hooks/useCreateArtifactSession", () => ({
	useCreateArtifactSession: () => ({ agentReady: true, create: mocks.create, pending: false }),
}));

vi.mock("../../hooks/useStartSessionFromArtifact", () => ({
	useStartSessionFromArtifact: () => vi.fn(),
}));

vi.mock("../../hooks/useProjectAvatars", () => ({
	projectAvatarKey: (ws: { id: string }) => ws.id,
	useProjectAvatars: () => new Map(),
}));

vi.mock("../../lib/navigate-to-session", () => ({
	useNavigateToSession: () => mocks.navigateToSession,
}));

vi.mock("../ArtifactSnapshotThumbnail", () => ({
	ArtifactSnapshotThumbnail: ({ row }: { row: ArtifactRow }) => (
		<div data-testid={`thumb-${row.name}`}>{row.name}</div>
	),
}));

vi.mock("../ArtifactPreviewModal", () => ({
	ArtifactPreviewModal: ({ artifact, onClose }: { artifact: ArtifactRow | null; onClose: () => void }) =>
		artifact ? (
			<div data-testid="artifact-preview-modal" role="dialog">
				<span>{artifact.name}</span>
				<button onClick={onClose} type="button">
					Close preview
				</button>
			</div>
		) : null,
}));

vi.mock("../ArtifactActionsMenu", () => ({
	DeferredArtifactActionsMenu: (props: { share?: unknown; artifact: ArtifactRow }) => (
		<span data-has-share={String(Boolean(props.share))} data-testid={`actions-${props.artifact.name}`} />
	),
}));

function makeRow(name: string, overrides: Partial<ArtifactRow> = {}): ArtifactRow {
	return {
		path: `artifacts/${name}`,
		name,
		kind: "markdown",
		updatedAt: "2026-12-17T09:50:00.000Z",
		sessionId: "s-1",
		sessionTitle: "Fix login redirect",
		projectId: "ao-demo",
		...overrides,
	};
}

function renderPage() {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={qc}>
			<TooltipProvider>
				<ShellArtifactsPage />
			</TooltipProvider>
		</QueryClientProvider>,
	);
}

describe("ShellArtifactsPage", () => {
	beforeEach(() => {
		window.localStorage.clear();
		useArtifactsViewStore.setState({ view: "gallery", sort: "updated", pinnedArtifactIds: [] });
		mocks.create.mockReset();
		mocks.routerBack.mockReset();
		mocks.groups = [
			{
				id: "ao-demo",
				name: "ao-demo",
				isScratchpad: false,
				cloud: false,
				rows: [
					makeRow("login-flow.md", { updatedAt: "2026-12-17T09:58:00.000Z" }),
					makeRow("export-sample.csv", { kind: "file", updatedAt: "2026-12-17T09:40:00.000Z" }),
				],
			},
			{
				id: SHARED_WITH_ME_GROUP_ID,
				name: "Shared with me",
				isScratchpad: false,
				cloud: true,
				rows: [
					makeRow("cloud-shared.md", {
						shared: { linkId: "lnk-1", access: "anyone" },
					}),
				],
			},
		];
	});

	it("renders readout, Recently opened and Library sections, and hides Cloud Share surfaces", () => {
		renderPage();

		expect(screen.getByTestId("artifacts-readout")).toHaveTextContent("2 files · 1 project");
		expect(screen.getByTestId("artifacts-recent-section")).toBeInTheDocument();
		expect(screen.getByTestId("artifacts-library-section")).toBeInTheDocument();

		// Cloud / Shared-with-me artifacts are filtered out and no share prop is passed.
		expect(screen.queryByText("cloud-shared.md")).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: /Share/i })).not.toBeInTheDocument();
		for (const menu of screen.getAllByTestId("actions-login-flow.md")) {
			expect(menu).toHaveAttribute("data-has-share", "false");
		}
	});

	it("switches between gallery and list views, filters by search, opens preview, and navigates back on Esc", async () => {
		const user = userEvent.setup();
		renderPage();

		await user.click(screen.getByRole("button", { name: "List view" }));
		expect(useArtifactsViewStore.getState().view).toBe("list");

		const search = screen.getByRole("searchbox", { name: "Search artifacts" });
		await user.type(search, "export");
		expect(screen.queryByTestId("artifacts-recent-section")).not.toBeInTheDocument();
		expect(screen.getAllByTestId("artifact-card")).toHaveLength(1);
		expect(screen.getByText("export-sample.csv")).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: /export-sample\.csv/ }));
		const modal = screen.getByTestId("artifact-preview-modal");
		expect(within(modal).getByText("export-sample.csv")).toBeInTheDocument();

		await user.click(within(modal).getByRole("button", { name: "Close preview" }));
		expect(screen.queryByTestId("artifact-preview-modal")).not.toBeInTheDocument();

		await user.clear(search);
		search.blur();
		fireEvent.keyDown(window, { key: "Escape" });
		expect(mocks.routerBack).toHaveBeenCalledOnce();
	});
});
