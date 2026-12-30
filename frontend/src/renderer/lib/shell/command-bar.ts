// Fork addition (Shell). Command bar model, ranking, unified menu integration,
// vocabulary sanitization, and fork route navigation.

import type { UseNavigateResult } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { appI18n } from "../../i18n";
import type { CrewJob } from "../../types/crew";
import {
	CLOUD_PROJECT_KIND,
	STANDALONE_WORKSPACE_ID,
	findProjectOrchestrator,
	isOrchestratorSession,
	openPRs,
	sessionIsActive,
	workerSessions,
	type WorkspaceSession,
	type WorkspaceSummary,
} from "../../types/workspace";
import { withoutBotSessions } from "../bots";
import {
	fileSearchSessions,
	findSession,
	isSearchGroup,
	matchScore,
	sessionSupportsFileSearch,
	workspaceFileSearchTarget,
	type CommandGroupId,
	type CommandItem,
	type CommandPaletteContext,
	type DisplayGroup,
	type NavigateTarget,
	type ProjectActionContext,
} from "../command-palette";
import { crewAvailable } from "../crew/crew-scope";
import { formatTimeTerse } from "../format-time";
import { sessionNavigateTarget as buildSessionTarget } from "../navigate-to-session";
import { sessionBranchPresentation } from "../session-branch";
import { importableProject } from "../session-import";
import { getSessionStatusDotView } from "../session-presentation";
import { isArchivedSession } from "../standalone-archive";
import { isForkNavigateTarget, projectTabNavigateTarget } from "./fork-routes";
import { buildProjectMenuModel } from "./menus";
import {
	classifySessionNeedsYou,
	parseTimestampMs,
	selectNeedsYou,
	sessionTimestamp,
	visibleProjectSessions,
} from "./needs-you";
import { projectCounts } from "./rollups";
import { forkHidesCloud, forkHidesGlobalSettingsSection } from "./shell-flags";

export interface ForkCommandBarMeta {
	needsYouCount?: number;
	plansCount?: number;
	pullRequestsCount?: number;
	/** The connected team, if there is one. */
	teamName?: string;
	crewJobsByProject?: Readonly<Record<string, readonly CrewJob[]>>;
	sessionsById?: ReadonlyMap<string, WorkspaceSession>;
	crewJobsById?: ReadonlyMap<string, CrewJob>;
	copyPath?: (path: string) => void;
	nowMs?: number;
}

const IMPORT_SESSION_KEYWORDS = [
	"import",
	"chats",
	"sessions",
	"conversations",
	"history",
	"existing",
	"resume",
	"continue",
	"claude code",
	"codex",
	"terminal",
];

const FORK_GROUP_ORDER: readonly CommandGroupId[] = [
	"session",
	"current",
	"sessions",
	"projects",
	"global",
	"settings",
	"artifacts",
	"prs",
];

const HIDDEN_REGISTRY_IDS: ReadonlySet<string> = new Set([
	"setting:color-theme",
	"setting:open-orchestrator-on-project-click",
	"setting:split-panes",
]);

const RECENT_SESSIONS_LIMIT = 5;
const MAX_FORK_SEARCH_RESULTS = 24;

function isSyntheticBranch(session: WorkspaceSession): boolean {
	return session.branch === `session/${session.id}`;
}

function visibleForkWorkspaces(workspaces: readonly WorkspaceSummary[]): WorkspaceSummary[] {
	const hideCloud = forkHidesCloud();
	const hideRemote = forkHidesGlobalSettingsSection("remoteHosts");
	return workspaces.filter((workspace) => {
		if (hideCloud && workspace.kind === CLOUD_PROJECT_KIND) return false;
		if (hideRemote && workspace.hostId) return false;
		return true;
	});
}

function isRegularProject(workspace: WorkspaceSummary): boolean {
	return workspace.id !== STANDALONE_WORKSPACE_ID && !workspace.standaloneAgent;
}

function sessionNavigateTarget(workspace: WorkspaceSummary, session: WorkspaceSession): NavigateTarget {
	return buildSessionTarget(workspace.id, session.id, workspace.hostId);
}

function sessionDetailSubtitle(workspace: WorkspaceSummary, session: WorkspaceSession, needsYou: boolean, t: TFunction): string {
	const place = workspace.id === STANDALONE_WORKSPACE_ID ? t("shell.command.quickSession") : workspace.name;
	if (needsYou) {
		return `${place} · ${t("shell.command.needsYouTag")}`;
	}
	const pr = openPRs(session)[0];
	if (pr) {
		return `${place} · PR #${pr.number}`;
	}
	const branch = sessionBranchPresentation(session).branch;
	if (branch && !isSyntheticBranch(session)) {
		return `${place} · ${branch}`;
	}
	return place;
}

function projectSubtitle(workspace: WorkspaceSummary, crewJobs: readonly CrewJob[], t: TFunction): string {
	const total = visibleProjectSessions(workspace).length;
	const { working } = projectCounts(workspace, crewJobs);
	const totalLabel = t("shell.command.sessionsCount", { count: total });
	if (working > 0) {
		return `${totalLabel} · ${t("shell.command.runningCount", { count: working })}`;
	}
	return totalLabel;
}

function copyTextAction(text: string, copyPath?: (path: string) => void): CommandItem["action"] {
	return copyPath
		? { kind: "run", run: () => copyPath(text) }
		: { kind: "copy-branch", branch: text };
}

export function buildForkCommands(
	ctx: CommandPaletteContext,
	t: TFunction = appI18n.t,
	meta: ForkCommandBarMeta = {},
): CommandItem[] {
	const workspaces = visibleForkWorkspaces(ctx.workspaces);
	const { currentProjectId, currentSessionId, currentHostId, restartingProjectIds } = ctx;
	const crewJobsByProject = meta.crewJobsByProject ?? {};
	const nowMs = meta.nowMs ?? Date.now();
	const items: CommandItem[] = [];

	const currentProject = currentProjectId
		? workspaces.find(
				(workspace) => workspace.id === currentProjectId && (workspace.hostId ?? "") === (currentHostId ?? ""),
			)
		: undefined;
	const currentSession = currentSessionId
		? currentProject?.sessions.find((session) => session.id === currentSessionId) ??
			findSession(workspaces, currentSessionId)?.session
		: undefined;

	const regularProjects = workspaces.filter(isRegularProject);

	// Per-project "In <project>" actions (searchOnly when off that project so
	// empty state stays crisp and typing a project name reveals its actions).
	for (const workspace of regularProjects) {
		const isCurrent = currentProject?.id === workspace.id && (currentProject.hostId ?? "") === (workspace.hostId ?? "");
		const restarting = Boolean(restartingProjectIds?.has(workspace.id));
		const hasLead = Boolean(findProjectOrchestrator(workspaces, workspace.id));
		const idPrefix = isCurrent ? "current:" : `project-in:${workspace.id}:`;

		items.push({
			id: `${idPrefix}new-session`,
			group: "current",
			title: t("shell.menu.project.newSession"),
			subtitle: isCurrent ? undefined : workspace.name,
			shortcut: isCurrent ? "new-session" : undefined,
			keywords: ["new session", "start", "agent", workspace.name, `project:${workspace.id}`],
			searchOnly: true,
			disabled: restarting,
			action: { kind: "open-new-task", projectId: workspace.id },
		});

		items.push({
			id: `${idPrefix}open-lead`,
			group: "current",
			title: hasLead ? t("shell.menu.project.openLeadChat") : t("shell.command.startLead"),
			subtitle: isCurrent ? undefined : workspace.name,
			shortcut: isCurrent ? "open-orchestrator" : undefined,
			keywords: ["lead", "lead chat", "open lead chat", "start lead", workspace.name, `project:${workspace.id}`],
			searchOnly: true,
			disabled: restarting,
			action: { kind: "open-orchestrator", projectId: workspace.id },
		});

		if (workspace.path && !workspace.hostId) {
			items.push({
				id: `${idPrefix}copy-path`,
				group: "current",
				title: t("shell.menu.project.copyPath"),
				subtitle: workspace.path,
				keywords: ["copy", "path", "folder", workspace.path, workspace.name, `project:${workspace.id}`],
				searchOnly: true,
				action: copyTextAction(workspace.path, meta.copyPath),
			});
		}

		if (isCurrent && importableProject(workspace)) {
			items.push({
				id: "current-import-sessions",
				group: "current",
				title: t("sessionImport.menuItem"),
				keywords: [...IMPORT_SESSION_KEYWORDS, workspace.name],
				searchOnly: true,
				action: { kind: "open-session-import", projectId: workspace.id },
			});
		}
	}

	if (!currentProject) {
		items.push({
			id: "current-new-session",
			group: "current",
			title: t("shell.menu.project.newSession"),
			shortcut: "new-session",
			keywords: ["new session", "start", "agent"],
			searchOnly: true,
			action: { kind: "run-shortcut", shortcut: "new-session" },
		});
		items.push({
			id: "current-new-quick-session",
			group: "current",
			title: t("shell.command.newQuickSession"),
			keywords: ["quick session", "standalone", "new session"],
			searchOnly: true,
			action: { kind: "open-new-task", projectId: STANDALONE_WORKSPACE_ID },
		});
	}

	const searchableCurrentSession =
		currentSession && sessionSupportsFileSearch(currentSession) ? currentSession : undefined;
	const searchableProjectSessions = currentProject ? fileSearchSessions(currentProject) : [];
	if (currentProject && (searchableCurrentSession || searchableProjectSessions.length > 0)) {
		items.push({
			id: "current-search-files",
			group: "current",
			title: t("shell.command.findFile"),
			...(searchableCurrentSession ? { shortcut: "quick-open-file" as const } : {}),
			keywords: [
				"find file",
				"go to file",
				"search files",
				"file",
				"path",
				searchableCurrentSession?.title ?? currentProject.name,
			],
			searchOnly: true,
			action: {
				kind: "open-file-search",
				projectId: currentProject.id,
				...(searchableCurrentSession
					? { target: workspaceFileSearchTarget(currentProject, searchableCurrentSession) }
					: {}),
			},
		});
	}

	const currentBranch = sessionBranchPresentation(currentSession).branch;
	if (currentSession && currentBranch && !isOrchestratorSession(currentSession) && !isSyntheticBranch(currentSession)) {
		items.push({
			id: "current-copy-branch",
			group: "session",
			title: t("shell.menu.session.copyBranchName"),
			subtitle: currentBranch,
			keywords: ["branch", "git", "copy", currentBranch, currentSession.title],
			searchOnly: true,
			action: { kind: "copy-branch", branch: currentBranch },
		});
	}

	// Sessions (unified: Needs you + active + crew jobs, no separate "Needs attention" group).
	type RankedSessionRow = { item: CommandItem; needsYou: boolean; at: number; index: number };
	const rankedSessions: RankedSessionRow[] = [];
	const claimedCrewSessionIds = new Set<string>();
	const needsYouJobIds = new Set(
		selectNeedsYou(workspaces, crewJobsByProject).flatMap((entry) => (entry.jobId ? [entry.jobId] : [])),
	);
	let rowOrder = 0;

	for (const workspace of workspaces) {
		const jobs = workspace.hostId ? [] : (crewJobsByProject[workspace.id] ?? []);
		for (const job of jobs) {
			if (job.archivedAt) continue;
			for (const seat of job.seats) {
				if (seat.sessionId) claimedCrewSessionIds.add(seat.sessionId);
			}
			const needsYou = needsYouJobIds.has(job.id);
			const ts = job.updatedAt || job.createdAt;
			rankedSessions.push({
				needsYou,
				at: parseTimestampMs(ts),
				index: rowOrder++,
				item: {
					id: `crew-job:${job.id}`,
					group: "sessions",
					title: job.title,
					subtitle: needsYou
						? `${workspace.name} · ${t("shell.command.needsYouTag")}`
						: workspace.name,
					state: ts ? formatTimeTerse(ts, nowMs) : undefined,
					keywords: [workspace.name, "crew", "crew session", needsYou ? "needs you" : ""].filter(Boolean),
					action: {
						kind: "navigate",
						target: {
							to: "/projects/$projectId/crew",
							params: { projectId: workspace.id },
							search: { job: job.id },
						},
					},
				},
			});
		}

		for (const session of withoutBotSessions(workerSessions(workspace.sessions))) {
			if (session.id === currentSessionId || claimedCrewSessionIds.has(session.id)) continue;
			const archived = isArchivedSession(session);
			const needsYou = !archived && classifySessionNeedsYou(session) !== null;
			const ts = sessionTimestamp(session);
			const branch = sessionBranchPresentation(session).branch ?? "";
			const prNumbers = openPRs(session).map((pr) => `#${pr.number}`);
			rankedSessions.push({
				needsYou,
				at: parseTimestampMs(ts),
				index: rowOrder++,
				item: {
					id: `session:${session.id}`,
					group: "sessions",
					title: session.title,
					subtitle: sessionDetailSubtitle(workspace, session, needsYou, t),
					state: ts ? formatTimeTerse(ts, nowMs) : undefined,
					status: getSessionStatusDotView(session),
					agent: session.provider,
					searchOnly: archived || !sessionIsActive(session),
					keywords: [
						workspace.name,
						branch,
						session.issueId ?? "",
						...prNumbers,
						needsYou ? "needs you" : "",
						workspace.id === STANDALONE_WORKSPACE_ID ? "quick session" : "",
					].filter(Boolean),
					action: { kind: "navigate", target: sessionNavigateTarget(workspace, session) },
					secondaryAction: { kind: "open-session-actions", sessionId: session.id },
				},
			});
		}
	}

	rankedSessions.sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || b.at - a.at || a.index - b.index);
	for (const entry of rankedSessions) {
		items.push(entry.item);
	}

	// Projects
	for (const workspace of regularProjects) {
		const jobs = workspace.hostId ? [] : (crewJobsByProject[workspace.id] ?? []);
		items.push({
			id: `project:${workspace.id}`,
			group: "projects",
			title: workspace.name,
			subtitle: projectSubtitle(workspace, jobs, t),
			keywords: [workspace.path, "project"],
			action: { kind: "navigate", target: { to: "/projects/$projectId", params: { projectId: workspace.id } } },
			secondaryAction: { kind: "open-view", view: { mode: "project-actions", projectId: workspace.id } },
		});
	}

	// Top-level "Go to" places in sidebar order, with keys and live counts.
	const needsYouCount = meta.needsYouCount ?? 0;
	const plansCount = meta.plansCount ?? 0;
	const pullRequestsCount = meta.pullRequestsCount ?? 0;

	items.push({
		id: "fork-go-home",
		group: "global",
		title: t("shell.command.goTo.home"),
		shortcut: "go-home",
		keywords: ["home", "start"],
		action: { kind: "navigate", target: { to: "/" } },
	});
	items.push({
		id: "fork-go-needs-you",
		group: "global",
		title: t("shell.command.goTo.needsYou"),
		shortcut: "go-needs-you",
		state: needsYouCount > 0 ? String(needsYouCount) : undefined,
		keywords: ["needs you", "inbox", "waiting", "questions", "review"],
		action: { kind: "navigate", target: { to: "/needs-you" } },
	});
	items.push({
		id: "fork-go-plans",
		group: "global",
		title: t("shell.command.goTo.plans"),
		shortcut: "go-plans",
		state: plansCount > 0 ? String(plansCount) : undefined,
		keywords: ["plans", "plan", "steps"],
		action: { kind: "navigate", target: { to: "/plans" } },
	});
	items.push({
		id: "fork-go-pull-requests",
		group: "global",
		title: t("shell.command.goTo.pullRequests"),
		state: pullRequestsCount > 0 ? String(pullRequestsCount) : undefined,
		keywords: ["pull requests", "prs", "reviews", "merge"],
		action: { kind: "navigate", target: { to: "/pull-requests" } },
	});
	items.push({
		id: "fork-go-automations",
		group: "global",
		title: t("shell.command.goTo.automations"),
		keywords: ["automations", "schedule", "scheduled", "cron", "recurring"],
		action: { kind: "navigate", target: { to: "/automations" } },
	});
	items.push({
		id: "fork-go-artifacts",
		group: "global",
		title: t("shell.command.goTo.artifacts"),
		keywords: ["artifacts", "deliverables", "outputs", "files"],
		action: { kind: "navigate", target: { to: "/artifacts" } },
	});
	if (meta.teamName !== undefined) {
		items.push({
			id: "fork-go-team",
			group: "global",
			title: t("team.title"),
			state: meta.teamName || undefined,
			keywords: ["team", "teammates", "colleagues", "people", "live"],
			action: { kind: "navigate", target: { to: "/team" } },
		});
	}
	items.push({
		id: "fork-go-archive",
		group: "global",
		title: t("shell.command.goTo.archive"),
		keywords: ["archive", "archived", "restore", "history"],
		action: {
			kind: "navigate",
			target: currentProject
				? { to: "/archive", search: { project: currentProject.id } }
				: { to: "/archive" },
		},
	});
	items.push({
		id: "fork-go-settings",
		group: "global",
		title: t("shell.command.goTo.settings"),
		shortcut: "open-settings",
		keywords: ["settings", "preferences", "config"],
		action: { kind: "navigate", target: { to: "/settings" } },
	});
	items.push({
		id: "fork-go-usage",
		group: "global",
		title: t("shell.command.goTo.usage"),
		keywords: ["usage", "cost", "tokens", "limits", "quota"],
		searchOnly: true,
		action: { kind: "navigate", target: { to: "/usage" } },
	});

	// Per-project Go to tabs (Board, Map, Studio, Crew) and Settings (Project settings)
	for (const workspace of regularProjects) {
		const canCrew = crewAvailable(workspace);
		items.push({
			id: `fork-go-board:${workspace.id}`,
			group: "global",
			title: t("shell.menu.project.board"),
			subtitle: workspace.name,
			shortcut: "project-tab-board",
			keywords: ["board", "project", workspace.name],
			searchOnly: true,
			action: { kind: "navigate", target: projectTabNavigateTarget("project-tab-board", workspace.id) },
		});
		if (canCrew) {
			items.push({
				id: `fork-go-map:${workspace.id}`,
				group: "global",
				title: t("shell.menu.project.map"),
				subtitle: workspace.name,
				shortcut: "project-tab-map",
				keywords: ["map", "code map", workspace.name],
				searchOnly: true,
				action: { kind: "navigate", target: projectTabNavigateTarget("project-tab-map", workspace.id) },
			});
			items.push({
				id: `fork-go-studio:${workspace.id}`,
				group: "global",
				title: t("shell.menu.project.studio"),
				subtitle: workspace.name,
				shortcut: "project-tab-studio",
				keywords: ["studio", "crew floor", workspace.name],
				searchOnly: true,
				action: { kind: "navigate", target: projectTabNavigateTarget("project-tab-studio", workspace.id) },
			});
			items.push({
				id: `fork-go-crew:${workspace.id}`,
				group: "global",
				title: t("shell.menu.project.crew"),
				subtitle: workspace.name,
				shortcut: "project-tab-crew",
				keywords: ["crew", "members", "rules", "memory", workspace.name],
				searchOnly: true,
				action: { kind: "navigate", target: projectTabNavigateTarget("project-tab-crew", workspace.id) },
			});
		}
		items.push({
			id: `fork-go-archive:${workspace.id}`,
			group: "global",
			title: t("shell.menu.project.archive"),
			subtitle: workspace.name,
			keywords: ["archive", "archived", "restore", workspace.name],
			searchOnly: true,
			action: {
				kind: "navigate",
				target: { to: "/archive", search: { project: workspace.id } },
			},
		});
		items.push({
			id: `fork-project-settings:${workspace.id}`,
			group: "settings",
			title: t("shell.menu.project.settings"),
			subtitle: workspace.name,
			shortcut: "project-tab-settings",
			keywords: ["settings", "project settings", "config", workspace.name],
			searchOnly: true,
			action: { kind: "navigate", target: projectTabNavigateTarget("project-tab-settings", workspace.id) },
		});
	}

	// Utility global commands (searchOnly so empty state stays focused on Recent sessions + Go to)
	items.push({
		id: "global-new-project",
		group: "global",
		title: t("command.newProject"),
		keywords: ["add", "import", "repo", "project", "folder"],
		searchOnly: true,
		action: { kind: "open-new-project" },
	});
	items.push({
		id: "global-theme",
		group: "global",
		title: t("command.toggleTheme"),
		keywords: ["dark", "light", "appearance", "theme"],
		searchOnly: true,
		action: { kind: "toggle-theme" },
	});
	items.push({
		id: "global-report-problem",
		group: "global",
		title: t("report.action"),
		keywords: ["bug", "report", "issue", "triage", "feedback"],
		searchOnly: true,
		action: { kind: "report-problem" },
	});
	items.push({
		id: "global-import-sessions",
		group: "global",
		title: t("sessionImport.foldersTitle"),
		subtitle: t("settings.harness.thisComputer"),
		keywords: [...IMPORT_SESSION_KEYWORDS, "folders", "projects"],
		searchOnly: true,
		action: { kind: "open-session-import" },
	});

	// Pull requests (searchable by number or title)
	for (const workspace of workspaces) {
		for (const session of withoutBotSessions(workerSessions(workspace.sessions))) {
			for (const pr of openPRs(session)) {
				const subtitle = `${session.title} · ${workspace.name}`;
				const prKeywords = [
					`#${pr.number}`,
					String(pr.number),
					pr.url,
					session.title,
					sessionBranchPresentation(session).branch ?? "",
					workspace.name,
					pr.state,
					"pr",
					"pull request",
				];
				items.push({
					id: `pr:${session.id}:${pr.number}`,
					group: "prs",
					title: `#${pr.number}`,
					subtitle,
					keywords: prKeywords,
					searchOnly: true,
					action: { kind: "navigate", target: sessionNavigateTarget(workspace, session) },
				});
				items.push({
					id: `pr-open:${session.id}:${pr.number}`,
					group: "prs",
					title: t("command.openPr", { number: pr.number }),
					subtitle,
					keywords: [...prKeywords, "open", "github"],
					searchOnly: true,
					action: { kind: "open-pr", url: pr.url },
				});
				items.push({
					id: `pr-copy:${session.id}:${pr.number}`,
					group: "prs",
					title: t("command.copyPrUrl", { number: pr.number }),
					subtitle,
					keywords: [...prKeywords, "copy", "url", "link"],
					searchOnly: true,
					action: { kind: "copy-pr-url", url: pr.url },
				});
			}
		}
	}

	return items;
}

export function buildForkProjectActions(
	workspace: WorkspaceSummary,
	ctx: ProjectActionContext,
	t: TFunction = appI18n.t,
): CommandItem[] {
	const isStandalone = workspace.id === STANDALONE_WORKSPACE_ID;
	const archivedCount = isStandalone ? 0 : workerSessions(workspace.sessions).filter(isArchivedSession).length;
	const canCrew = crewAvailable(workspace);
	const noop = () => undefined;
	const model = buildProjectMenuModel({
		pinned: ctx.isPinned,
		archivedCount,
		canCrew,
		hasPath: Boolean(workspace.path && !workspace.hostId),
		onNewSession: ctx.restarting ? undefined : noop,
		onOpenLeadChat: ctx.restarting ? undefined : noop,
		onOpenBoard: isStandalone ? undefined : noop,
		onOpenMap: canCrew ? noop : undefined,
		onOpenStudio: canCrew ? noop : undefined,
		onOpenCrew: canCrew ? noop : undefined,
		onOpenArchive: noop,
		onCopyPath: workspace.path && !workspace.hostId ? ctx.copyPath : undefined,
		onTogglePin: ctx.canPin ? () => ctx.setPinned(!ctx.isPinned) : undefined,
		onOpenSettings: isStandalone ? undefined : noop,
		onRemoveProject: ctx.remove && !workspace.shared ? ctx.remove : undefined,
	});

	const actionSpecs: Record<string, { action?: CommandItem["action"]; shortcut?: CommandItem["shortcut"] }> = {
		"project-new-session": { action: { kind: "open-new-task", projectId: workspace.id }, shortcut: "new-session" },
		"project-open-lead": { action: { kind: "open-orchestrator", projectId: workspace.id }, shortcut: "open-orchestrator" },
		"project-board": { action: { kind: "navigate", target: projectTabNavigateTarget("project-tab-board", workspace.id) }, shortcut: "project-tab-board" },
		"project-map": { action: { kind: "navigate", target: projectTabNavigateTarget("project-tab-map", workspace.id) }, shortcut: "project-tab-map" },
		"project-studio": { action: { kind: "navigate", target: projectTabNavigateTarget("project-tab-studio", workspace.id) }, shortcut: "project-tab-studio" },
		"project-crew": { action: { kind: "navigate", target: projectTabNavigateTarget("project-tab-crew", workspace.id) }, shortcut: "project-tab-crew" },
		"project-specs": { action: { kind: "navigate", target: projectTabNavigateTarget("project-tab-specs", workspace.id) }, shortcut: "project-tab-specs" },
		"project-archive": { action: { kind: "navigate", target: { to: "/archive", search: { project: workspace.id } } } },
		"project-copy-path": { action: { kind: "run", run: ctx.copyPath } },
		"project-pin": { action: { kind: "run", run: () => ctx.setPinned(!ctx.isPinned) } },
		"project-settings": { action: { kind: "navigate", target: projectTabNavigateTarget("project-tab-settings", workspace.id) }, shortcut: "project-tab-settings" },
		"project-remove": { action: ctx.remove ? { kind: "run", run: ctx.remove } : undefined },
	};

	return model.flatMap((entry): CommandItem[] => {
		if (entry.kind !== "item") return [];
		const spec = actionSpecs[entry.id];
		const title =
			entry.id === "project-open-lead" && !ctx.hasOrchestrator
				? t("shell.command.startLead")
				: t(entry.labelKey);
		return [{
			id: `project-action:${entry.id}`,
			group: "current",
			title,
			shortcut: spec?.shortcut,
			state: entry.count ? String(entry.count) : undefined,
			disabled: !entry.enabled || !spec?.action,
			disabledReason: !entry.enabled && entry.disabledReasonKey ? t(entry.disabledReasonKey) : undefined,
			action: spec?.action,
		}];
	});
}

export function sanitizeForkRegistryCommands(items: readonly CommandItem[], t: TFunction = appI18n.t): CommandItem[] {
	const result: CommandItem[] = [];
	for (const item of items) {
		if (HIDDEN_REGISTRY_IDS.has(item.id)) continue;
		switch (item.id) {
			case "shortcut:keyboard-shortcuts":
				result.push({
					...item,
					title: t("shell.shortcuts.title"),
					keywords: ["shortcuts", "keybindings", "hotkeys", "keys", "?"],
				});
				break;
			case "shortcut:open-orchestrator":
				result.push({
					...item,
					title: t("shell.menu.project.openLeadChat"),
					keywords: ["lead", "lead chat"],
				});
				break;
			case "shortcut:quick-open-file":
				result.push({
					...item,
					title: t("shell.command.findFile"),
				});
				break;
			case "shortcut:command-palette":
				result.push({
					...item,
					title: t("shell.command.title"),
				});
				break;
			case "shortcut:toggle-inspector":
				result.push({
					...item,
					title: t("shell.command.toggleDetails"),
					keywords: ["details", "right panel", "show", "hide"],
				});
				break;
			case "shortcut:previous-attention-session":
				result.push({
					...item,
					title: t("shell.command.previousNeedsYou"),
					keywords: ["needs you", "waiting", "previous"],
				});
				break;
			case "shortcut:next-attention-session":
				result.push({
					...item,
					title: t("shell.command.nextNeedsYou"),
					keywords: ["needs you", "waiting", "next"],
				});
				break;
			case "setting:developer-mode":
				result.push({
					...item,
					title: t("shell.command.showExperiments"),
					keywords: ["experiments", "labs", "preview"],
				});
				break;
			case "setting:session-interface":
				result.push({
					...item,
					title: t("shell.command.defaultView"),
					keywords: ["default view", "chat", "terminal"],
				});
				break;
			case "setting:chat-send-key":
				result.push({
					...item,
					title: t("shell.command.sendKey"),
				});
				break;
			case "setting:sound":
				result.push({
					...item,
					title: t("shell.command.playSound"),
				});
				break;
			default:
				result.push(item);
				break;
		}
	}
	return result;
}

export function buildShowAllResultsCommand(query: string, t: TFunction = appI18n.t, isMac = true): CommandItem {
	const trimmed = query.trim();
	return {
		id: "fork-show-all-results",
		group: "global",
		title: t("shell.command.showAllResults"),
		subtitle: t("shell.command.showAllResultsSubtitle", { query: trimmed }),
		state: isMac ? "⌘↵" : "Ctrl+↵",
		action: { kind: "navigate", target: { to: "/search", search: { q: trimmed } } },
	};
}

function forkGroupRank(id: string): number {
	const index = FORK_GROUP_ORDER.indexOf(id as CommandGroupId);
	return index === -1 ? FORK_GROUP_ORDER.length : index;
}

function inferProjectNameForCurrentItems(
	items: readonly CommandItem[],
	currentProjectName?: string,
	workspaces: readonly WorkspaceSummary[] = [],
): string | undefined {
	if (currentProjectName) return currentProjectName;
	const projectNames = new Set<string>();
	for (const item of items) {
		const match = item.id.match(/^project-in:([^:]+):/);
		if (match) {
			const ws = workspaces.find((candidate) => candidate.id === match[1]);
			if (ws) projectNames.add(ws.name);
		}
	}
	return projectNames.size === 1 ? [...projectNames][0] : undefined;
}

function forkGroupLabel(
	id: CommandGroupId,
	items: readonly CommandItem[],
	t: TFunction,
	currentProjectName?: string,
	workspaces?: readonly WorkspaceSummary[],
): string {
	switch (id) {
		case "current": {
			const projectName = inferProjectNameForCurrentItems(items, currentProjectName, workspaces);
			return projectName ? t("shell.command.group.inProject", { project: projectName }) : t("command.actions");
		}
		case "sessions":
			return t("shell.command.group.sessions");
		case "projects":
			return t("shell.command.group.projects");
		case "global":
			return t("shell.command.group.goTo");
		case "settings":
			return t("shell.command.group.settings");
		case "prs":
			return t("shell.command.group.pullRequests");
		case "artifacts":
			return t("artifacts.title");
		case "files":
			return t("command.group.files");
		case "content":
			return t("command.group.content");
		case "messages":
			return t("command.group.messages");
		case "search":
			return t("command.sessionText");
		default:
			return t("command.sessionFallback");
	}
}

export interface ForkDisplayGroupOptions {
	currentProjectName?: string;
	workspaces?: readonly WorkspaceSummary[];
	fallbackRecentItems?: readonly CommandItem[];
	isMac?: boolean;
}

export function forkDisplayGroups(
	items: readonly CommandItem[],
	query: string,
	t: TFunction = appI18n.t,
	options: ForkDisplayGroupOptions = {},
): DisplayGroup[] {
	const trimmed = query.trim();

	if (!trimmed) {
		const recentSessions = items
			.filter((item) => item.group === "sessions" && !item.searchOnly)
			.slice(0, RECENT_SESSIONS_LIMIT);
		const listedIds = new Set(recentSessions.map((item) => item.id.slice(item.id.indexOf(":") + 1)));
		const backfilled = [...recentSessions];
		for (const candidate of options.fallbackRecentItems ?? []) {
			if (backfilled.length >= RECENT_SESSIONS_LIMIT) break;
			if (candidate.action?.kind === "open-search-result" && listedIds.has(candidate.action.sessionId)) continue;
			backfilled.push(candidate);
		}
		const goToItems = items.filter((item) => item.group === "global" && !item.searchOnly);
		const groups: DisplayGroup[] = [];
		if (backfilled.length > 0) {
			groups.push({
				id: "sessions",
				label: t("shell.command.group.recentSessions"),
				items: backfilled,
			});
		}
		if (goToItems.length > 0) {
			groups.push({
				id: "global",
				label: t("shell.command.group.goTo"),
				items: goToItems,
			});
		}
		return groups;
	}

	const local = items.filter((item) => !isSearchGroup(item.group));
	const searched = items
		.filter((item) => isSearchGroup(item.group))
		.map((item, index) => ({ item, index, score: matchScore(trimmed, item) }))
		.sort((a, b) => b.score - a.score || a.index - b.index)
		.map((entry) => entry.item);

	const rankedLocal = local
		.map((item, index) => ({ item, index, score: matchScore(trimmed, item) }))
		.filter((entry) => entry.score > 0)
		.sort((a, b) => Number(Boolean(a.item.disabled)) - Number(Boolean(b.item.disabled)) || b.score - a.score || a.index - b.index)
		.slice(0, MAX_FORK_SEARCH_RESULTS);

	const grouped = new Map<CommandGroupId, { items: CommandItem[]; topScore: number }>();
	for (const { item, score } of rankedLocal) {
		const groupId: CommandGroupId = item.group === "attention" ? "sessions" : item.group;
		const existing = grouped.get(groupId);
		const effectiveScore = item.disabled ? 0 : score;
		if (existing) {
			existing.items.push(item);
			if (effectiveScore > existing.topScore) existing.topScore = effectiveScore;
		} else {
			grouped.set(groupId, { items: [item], topScore: effectiveScore });
		}
	}

	const localGroups: DisplayGroup[] = [...grouped.entries()]
		.sort((a, b) => b[1].topScore - a[1].topScore || forkGroupRank(a[0]) - forkGroupRank(b[0]))
		.map(([id, entry]) => ({
			id,
			label: forkGroupLabel(id, entry.items, t, options.currentProjectName, options.workspaces),
			items: entry.items,
		}));

	const searchGroups: DisplayGroup[] = (["files", "content", "messages"] as const)
		.map((id) => ({
			id,
			label: forkGroupLabel(id, [], t),
			items: searched.filter((item) => item.group === id).slice(0, 6),
		}))
		.filter((group) => group.items.length > 0);

	return [
		...localGroups,
		...searchGroups,
		{
			id: "show-all",
			label: "",
			items: [buildShowAllResultsCommand(trimmed, t, options.isMac ?? true)],
		},
	];
}

export function buildForkRootContextItems(
	currentSession: WorkspaceSession | undefined,
	currentProject: WorkspaceSummary | undefined,
	sessionRows: readonly CommandItem[],
	projectActions: readonly CommandItem[],
): CommandItem[] {
	const scopedSession = currentSession
		? sessionRows
				.filter((item) => item.id !== "menu:session-copy-branch-name")
				.map((item) => ({ ...item, group: "session" as const, searchOnly: true }))
		: [];
	const scopedProject = currentProject
		? projectActions
				.filter((item) => item.id === "project-action:project-pin" || item.id === "project-action:project-remove")
				.map((item) => ({ ...item, searchOnly: true }))
		: [];
	return [...scopedSession, ...scopedProject];
}

export function buildForkRootGroups(
	items: readonly CommandItem[],
	sessionSearchItems: readonly CommandItem[],
	query: string,
	t: TFunction = appI18n.t,
	options: Omit<ForkDisplayGroupOptions, "fallbackRecentItems"> = {},
): DisplayGroup[] {
	const trimmed = query.trim();
	if (!trimmed) {
		return forkDisplayGroups(items, "", t, {
			...options,
			fallbackRecentItems: sessionSearchItems,
		});
	}
	const groups = forkDisplayGroups(items, trimmed, t, options);
	if (sessionSearchItems.length === 0) return groups;
	const searchGroup: DisplayGroup = {
		id: "search",
		label: t("command.sessionText"),
		items: [...sessionSearchItems],
	};
	const insertAt = groups.findIndex(
		(group) => group.id === "show-all" || isSearchGroup(group.id as CommandGroupId),
	);
	if (insertAt === -1) return [...groups, searchGroup];
	return [...groups.slice(0, insertAt), searchGroup, ...groups.slice(insertAt)];
}

export function navigateForkTarget(
	navigate: Pick<UseNavigateResult<string>, never> & ((options: never) => unknown) | ((options: { to: string; params?: Record<string, string>; search?: Record<string, unknown> }) => unknown),
	target: NavigateTarget,
): boolean {
	const go = navigate as (options: { to: string; params?: Record<string, string>; search?: Record<string, unknown> }) => unknown;
	if (target.to === "/projects/$projectId/settings") {
		void go({ to: target.to, params: target.params });
		return true;
	}
	if (!isForkNavigateTarget(target)) return false;
	switch (target.to) {
		case "/needs-you":
		case "/pull-requests":
		case "/team":
			void go({ to: target.to });
			return true;
		case "/plans":
		case "/archive":
		case "/search":
			void go({ to: target.to, search: target.search ?? {} });
			return true;
		case "/projects/$projectId/map":
		case "/projects/$projectId/crew":
		case "/projects/$projectId/specs":
			void go({ to: target.to, params: target.params, search: target.search ?? {} });
			return true;
		case "/projects/$projectId/studio":
		case "/projects/$projectId/crew/manage":
			void go({ to: target.to, params: target.params });
			return true;
	}
}
