import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STANDALONE_WORKSPACE_ID, type WorkspaceSession, type WorkspaceSummary } from "../../types/workspace";
import { SessionCrumb, SessionHeaderPresenceContext } from "./SessionCrumb";

const { mockNavigate } = vi.hoisted(() => ({
	mockNavigate: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => mockNavigate,
}));

function makeSession(overrides: Partial<WorkspaceSession> = {}): WorkspaceSession {
	return {
		id: "sess-1",
		workspaceId: "ao-demo",
		workspaceName: "ao-demo",
		title: "Fix login redirect",
		provider: "claude-code",
		kind: "worker",
		mode: "chat",
		branch: "fix/login-redirect",
		status: "working",
		updatedAt: "2026-12-10T10:00:00Z",
		prs: [],
		...overrides,
	};
}

beforeEach(() => {
	mockNavigate.mockReset();
	window.localStorage.clear();
});

afterEach(() => {
	cleanup();
});

describe("SessionCrumb", () => {
	it("shows project name and session title and navigates to the project Board tab on click", () => {
		const workspace: WorkspaceSummary = {
			id: "ao-demo",
			name: "ao-demo",
			path: "/repos/ao-demo",
			kind: "single_repo",
			type: "main",
			sessions: [],
		};
		window.localStorage.setItem("ao.project.last-tab", JSON.stringify({ "ao-demo": "map" }));

		render(<SessionCrumb session={makeSession()} workspace={workspace} />);

		expect(screen.getByTestId("session-crumb")).toHaveAttribute("data-quick-session", "false");
		expect(screen.getByTestId("session-crumb-parent")).toHaveTextContent("ao-demo");
		expect(screen.getByTestId("session-crumb-current")).toHaveTextContent("Fix login redirect");

		fireEvent.click(screen.getByTestId("session-crumb-parent"));
		expect(mockNavigate).toHaveBeenCalledWith({ to: "/projects/$projectId", params: { projectId: "ao-demo" } });
		expect(JSON.parse(window.localStorage.getItem("ao.project.last-tab") ?? "{}")).toEqual({ "ao-demo": "board" });
	});

	it("renders Quick sessions breadcrumb for standalone sessions and navigates Home on click", () => {
		const quickSession = makeSession({
			id: "quick-1",
			workspaceId: STANDALONE_WORKSPACE_ID,
			workspaceName: "Sessions",
			title: "Draft release notes",
		});

		render(<SessionCrumb session={quickSession} />);

		expect(screen.getByTestId("session-crumb")).toHaveAttribute("data-quick-session", "true");
		expect(screen.getByTestId("session-crumb-parent")).toHaveTextContent("Quick sessions");
		expect(screen.getByTestId("session-crumb-current")).toHaveTextContent("Draft release notes");

		fireEvent.click(screen.getByTestId("session-crumb-parent"));
		expect(mockNavigate).toHaveBeenCalledWith({ to: "/" });
	});

	it("yields when skipWhenInsideHeader is true inside SessionHeaderPresenceContext", () => {
		const { container } = render(
			<SessionHeaderPresenceContext.Provider value={true}>
				<SessionCrumb session={makeSession()} skipWhenInsideHeader />
			</SessionHeaderPresenceContext.Provider>,
		);
		expect(container).toBeEmptyDOMElement();
	});
});
