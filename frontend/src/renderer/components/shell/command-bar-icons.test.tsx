import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CommandItem } from "../../lib/command-palette";
import type { CrewJob } from "../../types/crew";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import {
	ForkCommandFooter,
	ForkCommandSubtitle,
	ForkCommandTitle,
	ForkCommandTrailing,
	renderForkCommandLead,
} from "./command-bar-icons";

function makeSession(overrides: Partial<WorkspaceSession> & { id: string }): WorkspaceSession {
	return {
		workspaceId: "ao-demo",
		workspaceName: "ao-demo",
		title: overrides.id,
		provider: "claude-code",
		kind: "worker",
		branch: `fix/${overrides.id}`,
		status: "working",
		updatedAt: "2026-12-17T10:00:00Z",
		prs: [],
		...overrides,
	};
}

describe("Command bar presentation helpers", () => {
	it("renders empty quick-switch and typed footer key hints with Bridge glyphs", () => {
		const { rerender } = render(
			<ForkCommandFooter hasSelection isRoot typedQuery="" isMac />,
		);
		expect(screen.getByText("Move")).toBeInTheDocument();
		expect(screen.getByText("Open")).toBeInTheDocument();
		expect(screen.getByText("type to search everything")).toBeInTheDocument();
		expect(screen.getByText("Close")).toBeInTheDocument();
		expect(screen.getByText("↵")).toBeInTheDocument();
		expect(screen.getByText("esc")).toBeInTheDocument();

		rerender(<ForkCommandFooter hasSelection isRoot typedQuery="demo" isMac />);
		expect(screen.getByText("Show all results")).toBeInTheDocument();
		expect(screen.queryByText("type to search everything")).toBeNull();

		rerender(<ForkCommandFooter hasSelection isRoot={false} typedQuery="" isMac={false} />);
		expect(screen.getByText("Back")).toBeInTheDocument();
	});

	it("renders both amber live count and shortcut key caps on Needs you, and key caps on Show all results", () => {
		const needsYouItem: CommandItem = {
			id: "fork-go-needs-you",
			group: "global",
			title: "Needs you",
			state: "4",
			shortcut: "go-needs-you",
		};
		const { container, rerender } = render(
			<ForkCommandTrailing item={needsYouItem} keys={["⇧", "⌘", "J"]} opensPicker={false} isMac />,
		);
		const stateEl = container.querySelector('[data-bhq-cmd-state="true"]');
		expect(stateEl).toHaveTextContent("4");
		expect(stateEl).toHaveAttribute("data-bhq-state-tone", "warn");
		expect(container.querySelectorAll('[data-slot="shortcut-caps"] kbd').length).toBe(3);

		const showAllItem: CommandItem = {
			id: "fork-show-all-results",
			group: "global",
			title: "Show all results",
			state: "⌘↵",
		};
		rerender(<ForkCommandTrailing item={showAllItem} opensPicker={false} isMac />);
		expect(
			Array.from(container.querySelectorAll('[data-slot="shortcut-caps"] kbd')).map((k) => k.textContent),
		).toEqual(["⌘", "↵"]);
	});

	it("highlights matched query spans in titles and subtitles and marks needs you tags amber", () => {
		const { container } = render(
			<div>
				<ForkCommandTitle text="ao-demo" query="demo" isContentGroup={false} />
				<ForkCommandSubtitle subtitle="ao-demo · needs you" query="demo" pathSubtitle={false} />
			</div>,
		);
		const matches = Array.from(container.querySelectorAll('[data-bhq-match="true"]'));
		expect(matches.map((node) => node.textContent)).toEqual(["demo", "demo"]);
		const needsTag = container.querySelector('[data-bhq-needs-you-tag="true"]');
		expect(needsTag).toHaveTextContent("needs you");
	});

	it("renders crew faces for crew sessions and status glyphs for worker sessions", () => {
		const workspaces: WorkspaceSummary[] = [
			{
				id: "ao-demo",
				name: "ao-demo",
				path: "/code/ao-demo",
				type: "main",
				sessions: [
					makeSession({ id: "s-work", status: "working" }),
					makeSession({ id: "s-ask", status: "needs_input", displayStatus: "Needs input" }),
					makeSession({ id: "s-idle", status: "idle" }),
				],
			},
		];
		const crewJobsByProject: Record<string, readonly CrewJob[]> = {
			"ao-demo": [
				{
					id: "job-1",
					projectId: "ao-demo",
					title: "Dark mode for the editor",
					input: { text: "Dark mode", links: [] },
					phase: "awaiting_approval",
					seats: [
						{ memberId: "captain", state: "waiting" },
						{ memberId: "designer", state: "idle" },
					],
					tasks: [],
					branch: "crew/dark-mode",
					latestSequence: 1,
					createdAt: "2026-12-17T10:00:00Z",
					updatedAt: "2026-12-17T10:00:00Z",
				},
			],
		};

		const crewNode = renderForkCommandLead({
			item: { id: "crew-job:job-1", group: "sessions", title: "Dark mode" },
			workspaces,
			crewJobsByProject,
		});
		const { container, rerender } = render(<>{crewNode}</>);
		expect(container.querySelector('[data-bhq-crew-faces="true"]')).not.toBeNull();

		rerender(
			<>
				{renderForkCommandLead({
					item: { id: "session:s-work", group: "sessions", title: "Working" },
					workspaces,
				})}
			</>,
		);
		expect(container.querySelector(".bhq-ov-spin")).not.toBeNull();

		rerender(
			<>
				{renderForkCommandLead({
					item: { id: "session:s-ask", group: "sessions", title: "Asking" },
					workspaces,
				})}
			</>,
		);
		expect(container.querySelector(".bhq-ov-q")).toHaveTextContent("?");

		expect(
			renderForkCommandLead({
				item: {
					id: "session:missing-remote",
					group: "sessions",
					title: "Remote",
					status: { className: "bg-status-working", breathe: false },
				},
				sessionsById: new Map(),
			}),
		).toBeUndefined();
	});
});
