// Fork addition (Shell). Sharp-list Projects section: project rows with plain
// figures (swapping in-place for Board / Orchestrator / More on hover), project
// dropdown/context menu with letter shortcuts, persisted expanded state, crew
// row, child sessions, drag-to-reorder, and remote hosts.
// Fork exception to DESIGN.md: plain numeric counts in project rows (approved 9 Dec).

import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCrewJobs, useCrewMembers } from "../../hooks/useCrew";
import { useProjectAvatars, projectAvatarKey } from "../../hooks/useProjectAvatars";
import type { RemoteHost } from "../../hooks/useRemoteHosts";
import { crewAvailable } from "../../lib/crew/crew-scope";
import {
	mergeClosedJobsWithSessions,
	partitionSidebarCrewJobs,
	withoutCrewSeatSessions,
} from "../../lib/shell/crew-sidebar";
import { projectCounts, visibleProjectSessions } from "../../lib/shell/rollups";
import { applyOrder, pinnedFirst } from "../../lib/sidebar-order";
import { isArchivedSession } from "../../lib/standalone-archive";
import { cn } from "../../lib/utils";
import { useSidebarOrderStore } from "../../stores/sidebar-order-store";
import { useUiStore } from "../../stores/ui-store";
import { CLOUD_PROJECT_KIND, STANDALONE_PROJECT_KIND, openPRs, type WorkspaceSession, type WorkspaceSummary } from "../../types/workspace";
import { SpinningIcon } from "../app-icons";
import { ConfirmDialog } from "../ConfirmDialog";
import { CrewJobRow, CrewJobRows } from "../crew/CrewJobRows";
import { NAV_ROW_HIGHLIGHT_HOST_CLASS, NavRowHighlight } from "../NavRowHighlight";
import { ProjectIcon } from "../ProjectIcon";
import { RemoteHostsSection } from "../RemoteHostsSection";
import { useCopyToClipboard } from "../SessionContextMenuItems";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuTrigger,
} from "../ui/context-menu";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { SessionRowItem } from "./SessionRows";
import { ShellIcons } from "./shell-icons";
import "./shell.css";

const EXPANDED_STORAGE_KEY = "ao.sidebar.expanded-projects";
const PROJECT_SESSION_CAP = 6;
const PROJECT_LIST_CAP = 10;

function readExpandedProjects(): Record<string, boolean> {
	try {
		const raw = window.localStorage.getItem(EXPANDED_STORAGE_KEY);
		if (!raw) return {};
		const parsed = JSON.parse(raw);
		return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, boolean>) : {};
	} catch {
		return {};
	}
}

function saveExpandedProjects(map: Record<string, boolean>): void {
	try {
		window.localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify(map));
	} catch {
		// ignore storage quota errors
	}
}

export interface ProjectRowsProps {
	workspaces: WorkspaceSummary[];
	workspaceError?: string;
	activeProjectId?: string;
	activeSessionId?: string;
	remoteHosts?: RemoteHost[];
	remoteWorkspaces?: WorkspaceSummary[];
	remoteFailedHostIds?: string[];
	onRetryRemoteHosts?: () => void;
	onAddProject: () => void;
	onOpenBoard: (projectId: string) => void;
	onOpenOrchestrator: (workspace: WorkspaceSummary) => void;
	onOpenSession: (projectId: string, sessionId: string) => void;
	onRemoveProject: (projectId: string, cloud: boolean) => void;
	onPinSession?: (session: WorkspaceSession) => void;
	onArchiveSession?: (session: WorkspaceSession) => void;
}

export function ProjectRows({
	workspaces,
	workspaceError,
	activeProjectId,
	activeSessionId,
	remoteHosts,
	remoteWorkspaces,
	remoteFailedHostIds,
	onRetryRemoteHosts,
	onAddProject,
	onOpenBoard,
	onOpenOrchestrator,
	onOpenSession,
	onRemoveProject,
	onPinSession,
	onArchiveSession,
}: ProjectRowsProps) {
	const { t } = useTranslation();
	const projectOrder = useSidebarOrderStore((s) => s.projectOrder);
	const pinnedProjectIds = useSidebarOrderStore((s) => s.pinnedProjectIds);
	const setProjectOrder = useSidebarOrderStore((s) => s.setProjectOrder);
	const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>(() => readExpandedProjects());
	const [showAllProjects, setShowAllProjects] = useState(false);
	const [dragProjectId, setDragProjectId] = useState<string | null>(null);
	const avatars = useProjectAvatars(workspaces);

	const regularProjects = useMemo(
		() => workspaces.filter((w) => w.kind !== STANDALONE_PROJECT_KIND && !w.standaloneAgent),
		[workspaces],
	);

	const orderedProjects = useMemo(
		() =>
			pinnedFirst(
				applyOrder(regularProjects, (w) => w.id, projectOrder, "start"),
				(w) => w.id,
				pinnedProjectIds,
			),
		[regularProjects, projectOrder, pinnedProjectIds],
	);

	// Auto-expand the project holding the currently active session.
	useEffect(() => {
		if (!activeSessionId) return;
		const owner = regularProjects.find((w) => w.sessions.some((s) => s.id === activeSessionId));
		if (!owner) return;
		setExpandedMap((prev) => {
			if (prev[owner.id]) return prev;
			const next = { ...prev, [owner.id]: true };
			saveExpandedProjects(next);
			return next;
		});
		window.requestAnimationFrame(() => {
			document.querySelector(`[data-session-row="${CSS.escape(activeSessionId)}"]`)?.scrollIntoView({ block: "nearest" });
		});
	}, [activeSessionId, regularProjects]);

	const toggleExpanded = useCallback((projectId: string) => {
		setExpandedMap((prev) => {
			const next = { ...prev, [projectId]: !prev[projectId] };
			saveExpandedProjects(next);
			return next;
		});
	}, []);

	const handleDropProject = useCallback(
		(targetId: string) => {
			if (!dragProjectId || dragProjectId === targetId) return;
			const dragPinned = pinnedProjectIds.includes(dragProjectId);
			const targetPinned = pinnedProjectIds.includes(targetId);
			if (dragPinned !== targetPinned) return;
			const ids = orderedProjects.map((w) => w.id);
			const fromIdx = ids.indexOf(dragProjectId);
			const toIdx = ids.indexOf(targetId);
			if (fromIdx < 0 || toIdx < 0) return;
			ids.splice(fromIdx, 1);
			ids.splice(toIdx, 0, dragProjectId);
			setProjectOrder(ids);
			setDragProjectId(null);
		},
		[dragProjectId, orderedProjects, pinnedProjectIds, setProjectOrder],
	);

	const listedProjects = showAllProjects ? orderedProjects : orderedProjects.slice(0, PROJECT_LIST_CAP);
	const hiddenProjects = Math.max(0, orderedProjects.length - listedProjects.length);

	return (
		<section aria-label={t("shell.projects.title", "Projects")} className="mt-[14px]" data-testid="shell-projects-section">
			<div className="mx-2 mb-0.5 flex h-[26px] items-center justify-between pl-[10px] pr-2 text-[12px] font-medium text-muted-foreground">
				<span>{t("shell.projects.title", "Projects")}</span>
				<Tooltip>
					<TooltipTrigger asChild>
						<button
							type="button"
							data-ao-target="add-project"
							data-telemetry-id="sidebar.new_project"
							aria-label={t("shell.newProject")}
							onClick={onAddProject}
							className="grid size-5 place-items-center rounded-[5px] text-[var(--shell-faint)] hover:bg-accent hover:text-foreground"
						>
							<ShellIcons.Plus size={14} />
						</button>
					</TooltipTrigger>
					<TooltipContent side="right">{t("shell.projects.add", "Add a project")}</TooltipContent>
				</Tooltip>
			</div>

			{workspaceError ? (
				<p className="px-4 py-2 text-[12px] text-[var(--shell-faint)]">{t("shell.couldNotLoadProjects", "Could not load projects")}</p>
			) : orderedProjects.length === 0 ? (
				<button
					type="button"
					data-testid="shell-add-project-empty"
					onClick={onAddProject}
					className={cn(
						NAV_ROW_HIGHLIGHT_HOST_CLASS,
						"relative mx-2 flex h-[30px] w-[calc(100%-16px)] items-center gap-[10px] rounded-[7px] pl-[10px] pr-2 text-left text-[13px] font-medium text-muted-foreground",
					)}
				>
					<NavRowHighlight />
					<ShellIcons.Plus size={16} className="relative z-[1] shrink-0" />
					<span className="relative z-[1] truncate">{t("shell.projects.add", "Add a project")}</span>
				</button>
			) : (
				<>
					{listedProjects.map((workspace, index) => (
						<ProjectRowItem
							key={workspace.id}
							workspace={workspace}
							avatarUrl={avatars.get(projectAvatarKey(workspace))}
							expanded={expandedMap[workspace.id] ?? index === 0}
							active={activeProjectId === workspace.id && !activeSessionId}
							activeSessionId={activeProjectId === workspace.id ? activeSessionId : undefined}
							pinned={pinnedProjectIds.includes(workspace.id)}
							onToggle={() => toggleExpanded(workspace.id)}
							onOpenBoard={() => onOpenBoard(workspace.id)}
							onOpenOrchestrator={() => onOpenOrchestrator(workspace)}
							onOpenSession={(sessionId) => onOpenSession(workspace.id, sessionId)}
							onRemove={() => onRemoveProject(workspace.id, workspace.kind === CLOUD_PROJECT_KIND)}
							onPinSession={onPinSession}
							onArchiveSession={onArchiveSession}
							onDragStart={() => setDragProjectId(workspace.id)}
							onDrop={() => handleDropProject(workspace.id)}
						/>
					))}
					{hiddenProjects > 0 ? (
						<button
							type="button"
							onClick={() => setShowAllProjects(true)}
							className="mx-2 flex h-[28px] w-[calc(100%-16px)] items-center pl-[36px] text-left text-[12.5px] text-[var(--shell-faint)] hover:text-muted-foreground"
						>
							{t("shell.showMoreCount", { count: hiddenProjects, defaultValue: "Show {{count}} more" })}
						</button>
					) : null}
				</>
			)}

			{remoteHosts && remoteHosts.length > 0 ? (
				<RemoteHostsSection
					hosts={remoteHosts}
					workspaces={remoteWorkspaces ?? []}
					failedHostIds={remoteFailedHostIds ?? []}
					onRetry={onRetryRemoteHosts ?? (() => undefined)}
					renderProject={(host, ws) => (
						<ProjectRowItem
							key={`${host.hostId}:${ws.id}`}
							workspace={ws}
							expanded={Boolean(expandedMap[ws.id])}
							active={activeProjectId === ws.id && !activeSessionId}
							activeSessionId={activeProjectId === ws.id ? activeSessionId : undefined}
							pinned={false}
							onToggle={() => toggleExpanded(ws.id)}
							onOpenBoard={() => onOpenBoard(ws.id)}
							onOpenOrchestrator={() => onOpenOrchestrator(ws)}
							onOpenSession={(sessionId) => onOpenSession(ws.id, sessionId)}
							onRemove={() => onRemoveProject(ws.id, false)}
							onDragStart={() => undefined}
							onDrop={() => undefined}
						/>
					)}
				/>
			) : null}
		</section>
	);
}

interface ProjectRowItemProps {
	workspace: WorkspaceSummary;
	avatarUrl?: string;
	expanded: boolean;
	active: boolean;
	activeSessionId?: string;
	pinned: boolean;
	onToggle: () => void;
	onOpenBoard: () => void;
	onOpenOrchestrator: () => void;
	onOpenSession: (sessionId: string) => void;
	onRemove: () => void;
	onPinSession?: (session: WorkspaceSession) => void;
	onArchiveSession?: (session: WorkspaceSession) => void;
	onDragStart: () => void;
	onDrop: () => void;
}

function ProjectRowItem({
	workspace,
	avatarUrl,
	expanded,
	active,
	activeSessionId,
	pinned,
	onToggle,
	onOpenBoard,
	onOpenOrchestrator,
	onOpenSession,
	onRemove,
	onPinSession,
	onArchiveSession,
	onDragStart,
	onDrop,
}: ProjectRowItemProps) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const requestNewTask = useUiStore((s) => s.requestNewTask);
	const openProjectSettings = useUiStore((s) => s.openProjectSettings);
	const openArchive = useUiStore((s) => s.openArchive);
	const setProjectPinned = useSidebarOrderStore((s) => s.setProjectPinned);
	const copyToClipboard = useCopyToClipboard();
	const [showAllSessions, setShowAllSessions] = useState(false);
	const [confirmRemove, setConfirmRemove] = useState(false);

	const canCrew = crewAvailable(workspace);
	const crewJobs = useCrewJobs(workspace.id, canCrew).data ?? [];
	const crewMembers = useCrewMembers(workspace.id, canCrew && crewJobs.length > 0).data ?? [];
	const counts = useMemo(() => projectCounts(workspace, crewJobs), [workspace, crewJobs]);
	const allVisibleSessions = useMemo(() => visibleProjectSessions(workspace), [workspace]);
	const sessionsById = useMemo(() => {
		const map = new Map<string, WorkspaceSession>();
		for (const s of workspace.sessions) map.set(s.id, s);
		return map;
	}, [workspace.sessions]);
	const sessions = useMemo(
		() => withoutCrewSeatSessions(allVisibleSessions, crewJobs),
		[allVisibleSessions, crewJobs],
	);
	const { openJobs, closedJobs } = useMemo(() => partitionSidebarCrewJobs(crewJobs), [crewJobs]);
	const combinedEntries = useMemo(
		() => mergeClosedJobsWithSessions(sessions, closedJobs),
		[sessions, closedJobs],
	);
	const archivedCount = useMemo(() => workspace.sessions.filter(isArchivedSession).length, [workspace.sessions]);
	const openPRCount = useMemo(
		() => workspace.sessions.reduce((acc, s) => acc + openPRs(s).length, 0),
		[workspace.sessions],
	);

	// Publish visible session order so Cmd+1..9 and Cmd+Shift+[/] follow this list.
	useEffect(() => {
		const ids = sessions.map((s) => s.id);
		useSidebarOrderStore.getState().setSessionOrder(workspace.id, ids);
		return () => useSidebarOrderStore.getState().clearSessionOrder(workspace.id);
	}, [workspace.id, sessions]);

	const pinnedSessions = sessions.filter((s) => s.isPinned).length;
	const cap = Math.max(PROJECT_SESSION_CAP, pinnedSessions);
	const listedEntries = showAllSessions ? combinedEntries : combinedEntries.slice(0, cap);
	const hiddenEntries = Math.max(0, combinedEntries.length - listedEntries.length);

	return (
		<div
			draggable
			onDragStart={onDragStart}
			onDragOver={(e) => e.preventDefault()}
			onDrop={onDrop}
			data-project-row={workspace.id}
		>
			<ContextMenu>
				<ContextMenuTrigger asChild>
			<div
				className={cn(
					"group/proj relative mx-2 flex h-[30px] w-[calc(100%-16px)] items-center rounded-[7px]",
					active && "bg-[var(--color-interactive-active)]",
				)}
			>
				<button
					type="button"
					data-sidebar="menu-button"
					onClick={() => {
						onToggle();
						onOpenBoard();
					}}
					className={cn(
						NAV_ROW_HIGHLIGHT_HOST_CLASS,
						"relative flex h-full min-w-0 flex-1 items-center gap-[10px] rounded-[7px] pl-[10px] pr-2 text-left text-[13px] font-medium leading-none text-foreground transition-none select-none",
					)}
				>
					{!active ? <NavRowHighlight /> : null}
					<span className="relative z-[1] flex size-4 shrink-0 items-center justify-center">
						<ProjectIcon avatarUrl={avatarUrl} name={workspace.name} seed={workspace.path || workspace.id} expanded={expanded} className="size-4" />
					</span>
					<span className="relative z-[1] min-w-0 flex-1 truncate">{workspace.name}</span>

					{/* Plain figures at rest; swapped in-place for hover actions so the label never moves. */}
					<span
						data-testid={`shell-project-counts-${workspace.id}`}
						className="relative z-[1] flex shrink-0 items-center gap-[9px] text-[12px] group-hover/proj:opacity-0 group-focus-within/proj:opacity-0"
					>
						{counts.needsYou > 0 ? (
							<span className="shell-tabular flex items-center gap-[3px] font-semibold text-[var(--color-status-in-review)]">
								<span className="text-[13px] font-bold leading-none">?</span>
								{counts.needsYou}
							</span>
						) : null}
						{counts.working > 0 ? (
							<span className="shell-tabular flex items-center gap-[3px] text-[var(--color-status-working)]">
								<SpinningIcon icon={ShellIcons.LoaderCircle} className="size-3 animate-spin motion-reduce:animate-none" />
								{counts.working}
							</span>
						) : null}
					</span>
				</button>

				{/* Hover actions sit in the exact same right slot as the counts. */}
				<div className="absolute right-[2px] z-[2] flex items-center opacity-0 group-hover/proj:opacity-100 group-focus-within/proj:opacity-100">
					<Tooltip>
						<TooltipTrigger asChild>
							<button
								type="button"
								aria-label={t("shell.projectMenu.openBoard", "Open board")}
								onClick={(e) => {
									e.stopPropagation();
									onOpenBoard();
								}}
								className="grid size-6 place-items-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-foreground"
							>
								<ShellIcons.SquareKanban size={14} />
							</button>
						</TooltipTrigger>
						<TooltipContent side="top">{t("shell.projectMenu.openBoard", "Open board")}</TooltipContent>
					</Tooltip>
					<Tooltip>
						<TooltipTrigger asChild>
							<button
								type="button"
								aria-label={t("shell.projectMenu.openOrchestrator", "Open orchestrator")}
								onClick={(e) => {
									e.stopPropagation();
									onOpenOrchestrator();
								}}
								className="grid size-6 place-items-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-foreground"
							>
								<ShellIcons.Bot size={14} />
							</button>
						</TooltipTrigger>
						<TooltipContent side="top">{t("shell.projectMenu.openOrchestrator", "Open orchestrator")}</TooltipContent>
					</Tooltip>
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<button
								type="button"
								data-telemetry-id="sidebar.project_menu"
								aria-label={t("shell.projectActions", { name: workspace.name })}
								onClick={(e) => e.stopPropagation()}
								className="grid size-6 place-items-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-foreground"
							>
								<ShellIcons.EllipsisVertical size={14} />
							</button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="start" side="right" className="w-[228px]">
							<DropdownMenuItem
								data-ao-target="new-session"
								onSelect={() => requestNewTask(workspace.id)}
								className="flex items-center gap-2.5"
							>
								<ShellIcons.SquarePen size={14} className="text-muted-foreground" />
								<span className="flex-1">{t("shell.projectMenu.newTask", "New task")}</span>
								<span className="text-[11.5px] text-[var(--shell-faint)]">N</span>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={onOpenOrchestrator} className="flex items-center gap-2.5">
								<ShellIcons.Bot size={14} className="text-muted-foreground" />
								<span className="flex-1">{t("shell.projectMenu.openOrchestrator", "Open orchestrator")}</span>
								<span className="text-[11.5px] text-[var(--shell-faint)]">O</span>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={onOpenBoard} className="flex items-center gap-2.5">
								<ShellIcons.SquareKanban size={14} className="text-muted-foreground" />
								<span className="flex-1">{t("shell.projectMenu.openBoard", "Open board")}</span>
								<span className="text-[11.5px] text-[var(--shell-faint)]">D</span>
							</DropdownMenuItem>
							{canCrew ? (
								<DropdownMenuItem
									onSelect={() => void navigate({ to: "/projects/$projectId/crew/manage", params: { projectId: workspace.id } })}
									className="flex items-center gap-2.5"
								>
									<ShellIcons.Users size={14} className="text-muted-foreground" />
									<span className="flex-1">{t("shell.projectMenu.crew", "Crew")}</span>
									<span className="text-[11.5px] text-[var(--shell-faint)]">R</span>
								</DropdownMenuItem>
							) : null}
							<DropdownMenuItem
								onSelect={() => openArchive({ projectId: workspace.id, hostId: workspace.hostId })}
								className="flex items-center gap-2.5"
							>
								<ShellIcons.Archive size={14} className="text-muted-foreground" />
								<span className="flex-1">{t("shell.archivedSessions", "Archived sessions")}</span>
								{archivedCount > 0 ? (
									<span className="shell-tabular text-[11.5px] text-[var(--shell-faint)]">{archivedCount}</span>
								) : null}
							</DropdownMenuItem>
							<DropdownMenuSeparator />
							<DropdownMenuItem
								onSelect={() => {
									if (workspace.path) copyToClipboard(workspace.path);
								}}
								className="flex items-center gap-2.5"
							>
								<ShellIcons.Copy size={14} className="text-muted-foreground" />
								<span className="flex-1">{t("shell.projectMenu.copyPath", "Copy path")}</span>
								<span className="text-[11.5px] text-[var(--shell-faint)]">C</span>
							</DropdownMenuItem>
							<DropdownMenuItem
								onSelect={() => setProjectPinned(workspace.id, !pinned)}
								className="flex items-center gap-2.5"
							>
								<ShellIcons.Pin size={14} className="text-muted-foreground" />
								<span className="flex-1">
									{pinned ? t("shell.projectMenu.unpin", "Unpin") : t("shell.projectMenu.pinToTop", "Pin to top")}
								</span>
								<span className="text-[11.5px] text-[var(--shell-faint)]">P</span>
							</DropdownMenuItem>
							<DropdownMenuItem
								onSelect={() => openProjectSettings(workspace.id, { cloudOrgId: workspace.cloudOrgId })}
								className="flex items-center gap-2.5"
							>
								<ShellIcons.Settings size={14} className="text-muted-foreground" />
								<span className="flex-1">{t("shell.projectMenu.settings", "Project settings")}</span>
								<span className="text-[11.5px] text-[var(--shell-faint)]">S</span>
							</DropdownMenuItem>
							<DropdownMenuSeparator />
							<DropdownMenuItem
								onSelect={() => setConfirmRemove(true)}
								className="flex items-center gap-2.5 text-destructive focus:text-destructive"
							>
								<ShellIcons.Trash2 size={14} className="text-destructive" />
								<span className="flex-1">{t("shell.projectMenu.remove", "Remove project")}</span>
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				</div>
			</div>
				</ContextMenuTrigger>
				<ContextMenuContent className="w-[228px]">
					<ContextMenuItem onSelect={() => requestNewTask(workspace.id)} className="flex items-center gap-2.5">
						<ShellIcons.SquarePen size={14} className="text-muted-foreground" />
						<span className="flex-1">{t("shell.projectMenu.newTask", "New task")}</span>
					</ContextMenuItem>
					<ContextMenuItem onSelect={onOpenOrchestrator} className="flex items-center gap-2.5">
						<ShellIcons.Bot size={14} className="text-muted-foreground" />
						<span className="flex-1">{t("shell.projectMenu.openOrchestrator", "Open orchestrator")}</span>
					</ContextMenuItem>
					<ContextMenuItem onSelect={onOpenBoard} className="flex items-center gap-2.5">
						<ShellIcons.SquareKanban size={14} className="text-muted-foreground" />
						<span className="flex-1">{t("shell.projectMenu.openBoard", "Open board")}</span>
					</ContextMenuItem>
					<ContextMenuSeparator />
					<ContextMenuItem onSelect={() => openProjectSettings(workspace.id, { cloudOrgId: workspace.cloudOrgId })} className="flex items-center gap-2.5">
						<ShellIcons.Settings size={14} className="text-muted-foreground" />
						<span className="flex-1">{t("shell.projectMenu.settings", "Project settings")}</span>
					</ContextMenuItem>
				</ContextMenuContent>
			</ContextMenu>

			{expanded ? (
				<div className="mb-1 mt-px">
					<CrewJobRows
						jobs={openJobs}
						members={crewMembers}
						sessionsById={sessionsById}
						activeSessionId={activeSessionId}
						firstOpenJobId={openJobs[0]?.id}
						onOpenSession={onOpenSession}
					/>
					{listedEntries.map((entry) =>
						entry.kind === "crew_job" ? (
							<CrewJobRow
								key={`crew-job:${entry.job.id}`}
								job={entry.job}
								members={crewMembers}
								sessionsById={sessionsById}
								activeSessionId={activeSessionId}
								onOpenSession={onOpenSession}
							/>
						) : (
							<SessionRowItem
								key={entry.session.id}
								session={entry.session}
								active={activeSessionId === entry.session.id}
								onSelect={() => onOpenSession(entry.session.id)}
								onPinToggle={onPinSession}
								onArchive={onArchiveSession}
							/>
						),
					)}
					{hiddenEntries > 0 ? (
						<button
							type="button"
							onClick={() => setShowAllSessions(true)}
							className="mx-2 flex h-[28px] w-[calc(100%-16px)] items-center pl-[50px] text-left text-[12.5px] font-[450] text-[var(--shell-faint)] hover:text-muted-foreground"
						>
							{t("shell.showMoreCount", { count: hiddenEntries, defaultValue: "Show {{count}} more" })}
						</button>
					) : null}
				</div>
			) : null}

			<ConfirmDialog
				open={confirmRemove}
				onOpenChange={setConfirmRemove}
				title={t("shell.projectMenu.removeConfirmTitle", { name: workspace.name, defaultValue: "Remove {{name}}?" })}
				description={
					openPRCount > 0
						? t("shell.projectMenu.removeConfirmOpenPRs", {
								count: openPRCount,
								defaultValue: "This project has {{count}} open pull requests. Files on disk are not deleted.",
							})
						: t("shell.projectMenu.removeConfirmBody", "Files on disk are not deleted.")
				}
				confirmLabel={t("shell.projectMenu.remove", "Remove project")}
				destructive
				onConfirm={() => {
					setConfirmRemove(false);
					onRemove();
				}}
			/>
		</div>
	);
}
