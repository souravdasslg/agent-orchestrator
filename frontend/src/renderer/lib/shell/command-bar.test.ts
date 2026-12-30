import { afterEach, describe, expect, it, vi } from "vitest";
import { appI18n } from "../../i18n";
import type { CrewJob } from "../../types/crew";
import {
	CLOUD_PROJECT_KIND,
	STANDALONE_WORKSPACE_ID,
	type WorkspaceSession,
	type WorkspaceSummary,
} from "../../types/workspace";
import { buildCommands, type CommandItem } from "../command-palette";
import { buildSettingsCommands, buildShortcutCommands } from "../palette-registry";
import {
	buildForkCommands,
	buildForkProjectActions,
	buildForkRootGroups,
	buildShowAllResultsCommand,
	forkDisplayGroups,
	navigateForkTarget,
	sanitizeForkRegistryCommands,
} from "./command-bar";

const shellState = vi.hoisted(() => ({ enabled: false }));

vi.mock("./shell-flag", () => ({
	shellEnabled: () => shellState.enabled,
}));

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
		lastInteractionAt: "2026-12-17T10:00:00Z",
		prs: [],
		...overrides,
	};
}

function makeWorkspaces(): WorkspaceSummary[] {
	return [
		{
			id: "ao-demo",
			name: "ao-demo",
			path: "/code/ao-demo",
			type: "main",
			sessions: [
				makeSession({
					id: "s-working",
					title: "Fix login redirect",
					status: "working",
					branch: "fix/login-redirect",
					lastInteractionAt: "2026-12-17T10:58:00Z",
				}),
				makeSession({
					id: "s-pr",
					title: "Add CSV export",
					status: "pr_open",
					lastInteractionAt: "2026-12-17T10:54:00Z",
					prs: [
						{
							url: "https://github.com/org/ao-demo/pull/214",
							number: 214,
							state: "open",
							ci: "passing",
							review: "pending",
							mergeability: "clean",
							reviewComments: false,
							updatedAt: "2026-12-17T10:54:00Z",
						},
					],
				}),
				makeSession({
					id: "s-input",
					title: "Cache user avatars",
					status: "needs_input",
					displayStatus: "Needs input",
					lastInteractionAt: "2026-12-17T10:26:00Z",
				}),
				makeSession({
					id: "s-lead",
					title: "Lead",
					kind: "orchestrator",
					status: "working",
				}),
				makeSession({
					id: "s-archived",
					title: "Old cleanup",
					status: "terminated",
					isTerminated: true,
				}),
			],
		},
		{
			id: "billing-api",
			name: "billing-api",
			path: "/code/billing-api",
			type: "main",
			sessions: [
				makeSession({
					id: "s-bill",
					workspaceId: "billing-api",
					workspaceName: "billing-api",
					title: "Migrate auth to sessions",
					status: "needs_input",
					displayStatus: "Needs input",
					lastInteractionAt: "2026-12-17T08:00:00Z",
				}),
			],
		},
		{
			id: STANDALONE_WORKSPACE_ID,
			name: "Quick sessions",
			path: "",
			type: "main",
			sessions: [
				makeSession({
					id: "s-quick",
					workspaceId: STANDALONE_WORKSPACE_ID,
					workspaceName: "Quick sessions",
					title: "Draft release notes",
					status: "working",
					branch: "session/s-quick",
					lastInteractionAt: "2026-12-17T10:20:00Z",
				}),
			],
		},
		{
			id: "cloud-proj",
			name: "cloud-proj",
			kind: CLOUD_PROJECT_KIND,
			path: "/cloud/proj",
			type: "main",
			sessions: [],
		},
	];
}

const byId = (items: readonly CommandItem[]) => new Map(items.map((item) => [item.id, item]));

describe("command-bar model", () => {
	afterEach(() => {
		shellState.enabled = false;
	});

	it("includes every top-level place and project tab with its shortcut key and route", () => {
		shellState.enabled = true;
		const items = buildForkCommands(
			{ workspaces: makeWorkspaces(), currentProjectId: "ao-demo" },
			appI18n.t,
			{ needsYouCount: 4, plansCount: 3, pullRequestsCount: 1, nowMs: Date.parse("2026-12-17T11:00:00Z") },
		);
		const map = byId(items);

		expect(map.get("fork-go-home")).toMatchObject({
			title: "Home",
			shortcut: "go-home",
			action: { kind: "navigate", target: { to: "/" } },
		});
		expect(map.get("fork-go-needs-you")).toMatchObject({
			title: "Needs you",
			shortcut: "go-needs-you",
			state: "4",
			action: { kind: "navigate", target: { to: "/needs-you" } },
		});
		expect(map.get("fork-go-plans")).toMatchObject({
			title: "Plans",
			shortcut: "go-plans",
			state: "3",
			action: { kind: "navigate", target: { to: "/plans" } },
		});
		expect(map.get("fork-go-pull-requests")).toMatchObject({
			title: "Pull requests",
			state: "1",
			action: { kind: "navigate", target: { to: "/pull-requests" } },
		});
		expect(map.get("fork-go-automations")?.action).toEqual({ kind: "navigate", target: { to: "/automations" } });
		expect(map.get("fork-go-artifacts")?.action).toEqual({ kind: "navigate", target: { to: "/artifacts" } });
		expect(map.get("fork-go-archive")?.action).toEqual({
			kind: "navigate",
			target: { to: "/archive", search: { project: "ao-demo" } },
		});
		expect(map.get("fork-go-usage")?.action).toEqual({ kind: "navigate", target: { to: "/usage" } });
		expect(map.get("fork-go-usage")?.keywords).not.toContain("billing");
		expect(map.get("fork-go-settings")).toMatchObject({
			title: "Settings",
			shortcut: "open-settings",
			action: { kind: "navigate", target: { to: "/settings" } },
		});

		expect(map.get("fork-go-board:ao-demo")).toMatchObject({
			title: "Board",
			subtitle: "ao-demo",
			shortcut: "project-tab-board",
			action: { kind: "navigate", target: { to: "/projects/$projectId", params: { projectId: "ao-demo" } } },
		});
		expect(map.get("fork-go-map:ao-demo")).toMatchObject({
			title: "Map",
			subtitle: "ao-demo",
			shortcut: "project-tab-map",
			action: { kind: "navigate", target: { to: "/projects/$projectId/map", params: { projectId: "ao-demo" } } },
		});
		expect(map.get("fork-go-studio:ao-demo")).toMatchObject({
			title: "Studio",
			subtitle: "ao-demo",
			shortcut: "project-tab-studio",
			action: { kind: "navigate", target: { to: "/projects/$projectId/studio", params: { projectId: "ao-demo" } } },
		});
		expect(map.get("fork-go-crew:ao-demo")).toMatchObject({
			title: "Crew",
			subtitle: "ao-demo",
			shortcut: "project-tab-crew",
			action: { kind: "navigate", target: { to: "/projects/$projectId/crew/manage", params: { projectId: "ao-demo" } } },
		});
		expect(map.get("fork-project-settings:ao-demo")).toMatchObject({
			title: "Project settings",
			subtitle: "ao-demo",
			shortcut: "project-tab-settings",
			action: { kind: "navigate", target: { to: "/projects/$projectId/settings", params: { projectId: "ao-demo" } } },
		});
		expect(map.has("project:cloud-proj")).toBe(false);
	});

	it("goes to the team only once one is connected", () => {
		shellState.enabled = true;
		const context = { workspaces: makeWorkspaces(), currentProjectId: "ao-demo" };
		expect(byId(buildForkCommands(context, appI18n.t, {})).has("fork-go-team")).toBe(false);
		expect(byId(buildForkCommands(context, appI18n.t, { teamName: "Night shift" })).get("fork-go-team")).toMatchObject({
			title: "Team",
			state: "Night shift",
			action: { kind: "navigate", target: { to: "/team" } },
		});
	});

	it("shows Recent sessions and Go to on empty query with no Needs attention group", () => {
		shellState.enabled = true;
		const crewJob: CrewJob = {
			id: "job-1",
			projectId: "ao-demo",
			title: "Dark mode for the editor",
			input: { text: "Add dark mode", links: [] },
			phase: "awaiting_approval",
			seats: [],
			tasks: [],
			branch: "crew/dark-mode",
			latestSequence: 1,
			createdAt: "2026-12-17T10:59:00Z",
			updatedAt: "2026-12-17T10:59:00Z",
		};
		const items = buildForkCommands(
			{ workspaces: makeWorkspaces() },
			appI18n.t,
			{
				needsYouCount: 4,
				plansCount: 3,
				pullRequestsCount: 1,
				crewJobsByProject: { "ao-demo": [crewJob] },
				nowMs: Date.parse("2026-12-17T11:00:00Z"),
			},
		);

		const groups = forkDisplayGroups(items, "", appI18n.t);
		expect(groups.map((g) => g.label)).toEqual(["Recent sessions", "Go to"]);
		expect(groups[0]!.items).toHaveLength(5);
		expect(groups[0]!.items[0]).toMatchObject({
			id: "crew-job:job-1",
			title: "Dark mode for the editor",
			subtitle: "ao-demo · needs you",
		});
		expect(groups[1]!.items.map((item) => item.title)).toEqual([
			"Home",
			"Needs you",
			"Plans",
			"Pull requests",
			"Automations",
			"Artifacts",
			"Archive",
			"Settings",
		]);
	});

	it("ranks ao-demo project first when typing demo, uses In ao-demo heading, and offers Show all results", () => {
		shellState.enabled = true;
		const workspaces = makeWorkspaces();
		const items = buildForkCommands({ workspaces }, appI18n.t, {
			nowMs: Date.parse("2026-12-17T11:00:00Z"),
		});
		const groups = buildForkRootGroups(items, [], "demo", appI18n.t, { workspaces, isMac: true });

		expect(groups[0]?.id).toBe("projects");
		expect(groups[0]?.items[0]).toMatchObject({
			id: "project:ao-demo",
			title: "ao-demo",
			action: { kind: "navigate", target: { to: "/projects/$projectId", params: { projectId: "ao-demo" } } },
		});
		expect(groups.find((g) => g.id === "current")?.label).toBe("In ao-demo");
		expect(groups.map((g) => g.id)).toContain("sessions");
		expect(groups.map((g) => g.id)).toContain("global");
		expect(groups.map((g) => g.id)).toContain("settings");
		expect(groups.at(-1)?.items[0]).toMatchObject({
			id: "fork-show-all-results",
			title: "Show all results",
			action: { kind: "navigate", target: { to: "/search", search: { q: "demo" } } },
		});
	});

	it("builds project actions in exact menu model order", () => {
		shellState.enabled = true;
		const workspace = makeWorkspaces()[0]!;
		const actions = buildForkProjectActions(
			workspace,
			{
				isPinned: false,
				canPin: true,
				restarting: false,
				hasOrchestrator: true,
				setPinned: vi.fn(),
				copyPath: vi.fn(),
				remove: vi.fn(),
			},
			appI18n.t,
		);

		expect(actions.map((item) => item.title)).toEqual([
			"New session",
			"Open lead chat",
			"Board",
			"Map",
			"Studio",
			"Crew",
			"Archive",
			"Copy path",
			"Pin to top",
			"Project settings",
			"Remove project",
		]);
	});

	it("sanitizes hidden settings and applies vocabulary renames without forbidden words", () => {
		shellState.enabled = true;
		const shortcutItems = buildShortcutCommands(appI18n.t, { splitPanes: true, session: "local" });
		const settingsItems = buildSettingsCommands(appI18n.t, { developerMode: true, diagnostics: false, mac: true });
		const sanitized = sanitizeForkRegistryCommands([...shortcutItems, ...settingsItems], appI18n.t);
		const map = byId(sanitized);

		expect(map.has("setting:color-theme")).toBe(false);
		expect(map.has("setting:open-orchestrator-on-project-click")).toBe(false);
		expect(map.has("setting:split-panes")).toBe(false);
		expect(map.get("shortcut:toggle-inspector")?.title).toBe("Toggle details");
		expect(map.get("shortcut:keyboard-shortcuts")?.title).toBe("Keyboard shortcuts");
		expect(map.get("shortcut:keyboard-shortcuts")?.keywords).toContain("?");
		expect(map.get("setting:developer-mode")?.title).toBe("Show experiments");
		expect(map.get("setting:session-interface")?.title).toBe("Default view");
		expect(map.get("setting:chat-send-key")?.title).toBe("Send key");
		expect(map.get("setting:sound")?.title).toBe("Play a sound");

		const allFork = [
			...buildForkCommands({ workspaces: makeWorkspaces(), currentProjectId: "ao-demo" }, appI18n.t),
			...sanitized,
			buildShowAllResultsCommand("test", appI18n.t),
		];
		const forbidden = /\b(daemon|inspector|orchestrator|dashboard|kanban|new task|needs attention|command palette)\b/i;
		for (const item of allFork) {
			expect(item.title).not.toMatch(forbidden);
			if (item.subtitle) expect(item.subtitle).not.toMatch(forbidden);
		}
	});

	it("routes every fork navigation target and preserves upstream buildCommands when shell is off", () => {
		const navigate = vi.fn();
		expect(navigateForkTarget(navigate, { to: "/needs-you" })).toBe(true);
		expect(navigate).toHaveBeenLastCalledWith({ to: "/needs-you" });
		expect(navigateForkTarget(navigate, { to: "/search", search: { q: "demo" } })).toBe(true);
		expect(navigate).toHaveBeenLastCalledWith({ to: "/search", search: { q: "demo" } });
		expect(navigateForkTarget(navigate, { to: "/projects/$projectId/settings", params: { projectId: "ao-demo" } })).toBe(true);
		expect(navigate).toHaveBeenLastCalledWith({ to: "/projects/$projectId/settings", params: { projectId: "ao-demo" } });
		expect(navigateForkTarget(navigate, { to: "/projects/$projectId/map", params: { projectId: "ao-demo" } })).toBe(true);
		expect(navigateForkTarget(navigate, { to: "/usage" })).toBe(false);

		shellState.enabled = false;
		const upstream = buildCommands({ workspaces: makeWorkspaces(), currentProjectId: "ao-demo" }, appI18n.t);
		expect(byId(upstream).has("current-new-task")).toBe(true);
		expect(byId(upstream).has("fork-go-needs-you")).toBe(false);

		shellState.enabled = true;
		const fork = buildCommands({ workspaces: makeWorkspaces(), currentProjectId: "ao-demo" }, appI18n.t);
		expect(byId(fork).has("fork-go-needs-you")).toBe(true);
		expect(byId(fork).has("current-new-task")).toBe(false);
	});
});
