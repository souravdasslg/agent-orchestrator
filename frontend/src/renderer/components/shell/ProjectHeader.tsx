// Fork addition (Shell). Unified project header with Board, Map, Studio, Crew,
// and Settings tabs, readout counts from the unified Needs you selector,
// non-spawning Open lead chat action, project menu, and keyboard tab switching.

import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Ellipsis, Plus } from "@/components/app-icons";
import { useSessionShortcut } from "../../hooks/useAppShortcut";
import { useCrewJobs, useCrewJobsAvailable } from "../../hooks/useCrew";
import { useProjectOrchestratorAction } from "../../hooks/useProjectOrchestratorAction";
import { useRemoteProjectQuery, useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import type { MessageKey } from "../../i18n";
import { crewEnabled } from "../../lib/crew/crew-flag";
import { crewAvailable } from "../../lib/crew/crew-scope";
import { projectNavigateTarget, sessionNavigateTarget } from "../../lib/navigate-to-session";
import { useShellMaybe } from "../../lib/shell-context";
import { useForkSessionMenuAvailable } from "../../lib/shell/fork-menu-commands";
import type { ShellMenuIconName } from "../../lib/shell/menus";
import { usePageEscape } from "../../lib/shell/page-escape";
import {
	availableProjectTabs,
	projectHeaderCounts,
	projectTabRoute,
	projectTabShortcutId,
	writeLastProjectTab,
	type ProjectTabId,
} from "../../lib/shell/project-tabs";
import { isArchivedSession } from "../../lib/standalone-archive";
import { useSidebarOrderStore } from "../../stores/sidebar-order-store";
import { useUiStore } from "../../stores/ui-store";
import { CLOUD_PROJECT_KIND, newestActiveOrchestrator } from "../../types/workspace";
import { ConfirmDialog } from "../ConfirmDialog";
import { useCopyToClipboard } from "../SessionContextMenuItems";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { ProjectMenuItems, SHELL_MENU_WIDTH_CLASS, ShellDropdownMenuScope, shellMenuIcon, type ProjectMenuProps } from "./menus";
import { ShellRemoveProjectDialog } from "./ShellRemoveProjectDialog";
import "./project-header.css";

const TAB_LABEL_KEY: Record<ProjectTabId, MessageKey> = {
	board: "shell.project.tabBoard",
	map: "shell.project.tabMap",
	studio: "shell.project.tabStudio",
	crew: "shell.project.tabCrew",
	specs: "shell.project.tabSpecs",
	settings: "shell.project.tabSettings",
};

const TAB_ICON_NAME: Record<ProjectTabId, ShellMenuIconName> = {
	board: "square-kanban",
	map: "map",
	studio: "building",
	crew: "users",
	specs: "file-text",
	settings: "sliders",
};

const TAB_ICON_CLASS = "bhq-ptab-icon size-icon-sm shrink-0";

export interface ProjectHeaderProps {
	projectId: string;
	hostId?: string;
	activeTab: ProjectTabId;
	/** Compact single-row variant (defaults true on Map and Studio). */
	compact?: boolean;
	/** Renders the header New session button as secondary when another surface owns the view's primary CTA (for example, the empty board card). */
	quietPrimaryAction?: boolean;
	/** Optional toolbar row rendered directly below the header (for example, Board filter). */
	toolbarSlot?: ReactNode;
}

export function ProjectHeader({
	projectId,
	hostId,
	activeTab,
	compact = activeTab === "map" || activeTab === "studio" || activeTab === "specs",
	quietPrimaryAction = false,
	toolbarSlot,
}: ProjectHeaderProps) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const shell = useShellMaybe();
	const copyToClipboard = useCopyToClipboard();
	const requestNewTask = useUiStore((s) => s.requestNewTask);
	const pinnedProjectIds = useSidebarOrderStore((s) => s.pinnedProjectIds);
	const setProjectPinned = useSidebarOrderStore((s) => s.setProjectPinned);
	const [confirmStartLead, setConfirmStartLead] = useState(false);
	const [confirmRemove, setConfirmRemove] = useState(false);

	const localWorkspaceQuery = useWorkspaceQuery({ enabled: !hostId });
	const remoteProjectQuery = useRemoteProjectQuery(hostId ?? "", projectId);
	const workspace = useMemo(
		() =>
			hostId
				? remoteProjectQuery.data
				: (localWorkspaceQuery.data ?? []).find((candidate) => candidate.id === projectId),
		[hostId, localWorkspaceQuery.data, projectId, remoteProjectQuery.data],
	);

	const canCrew = crewEnabled() && crewAvailable(workspace);
	const studioAvailable = useCrewJobsAvailable(projectId, canCrew);
	const tabs = useMemo(
		() =>
			availableProjectTabs(workspace, {
				crewOn: crewEnabled(),
				studioAvailable: studioAvailable !== false,
			}),
		[studioAvailable, workspace],
	);

	const crewJobs = useCrewJobs(projectId, canCrew && !compact).data ?? [];
	const counts = useMemo(
		() => (compact ? null : projectHeaderCounts(workspace, crewJobs)),
		[compact, crewJobs, workspace],
	);
	const orchestrator = useMemo(
		() => (workspace ? newestActiveOrchestrator(workspace.sessions) : undefined),
		[workspace],
	);

	const projectActions = useProjectOrchestratorAction({
		projectId,
		project: workspace,
		orchestrator,
		source: "board",
		hostId,
	});

	const guest = Boolean(workspace?.shared);
	const pinned = pinnedProjectIds.includes(projectId);
	const projectName = workspace?.name ?? projectId;
	const archivedCount = useMemo(
		() => (workspace?.sessions ?? []).filter(isArchivedSession).length,
		[workspace?.sessions],
	);

	useEffect(() => {
		writeLastProjectTab(projectId, activeTab);
	}, [activeTab, projectId]);

	const selectTab = useCallback(
		(tab: ProjectTabId) => {
			if (!tabs.includes(tab)) return;
			writeLastProjectTab(projectId, tab);
			if (tab === activeTab) return;
			if (hostId && tab === "board") {
				void navigate(projectNavigateTarget(projectId, hostId));
				return;
			}
			void navigate(projectTabRoute(tab, projectId));
		},
		[activeTab, hostId, navigate, projectId, tabs],
	);

	const handleLeadAction = useCallback(() => {
		if (guest) return;
		if (orchestrator) {
			void navigate(sessionNavigateTarget(projectId, orchestrator.id, hostId));
			return;
		}
		setConfirmStartLead(true);
	}, [guest, hostId, navigate, orchestrator, projectId]);

	const handleNewSession = useCallback(() => {
		if (guest) return;
		requestNewTask(projectId, hostId);
	}, [guest, hostId, projectId, requestNewTask]);

	const canOpenLead = !guest && !projectActions.isSpawning && !projectActions.isProjectRestarting && !projectActions.isProvisioning;
	useSessionShortcut("project-tab-board", () => selectTab("board"), tabs.includes("board"));
	useSessionShortcut("project-tab-map", () => selectTab("map"), tabs.includes("map"));
	useSessionShortcut("project-tab-studio", () => selectTab("studio"), tabs.includes("studio"));
	useSessionShortcut("project-tab-crew", () => selectTab("crew"), tabs.includes("crew"));
	useSessionShortcut("project-tab-specs", () => selectTab("specs"), tabs.includes("specs"));
	useSessionShortcut("project-tab-settings", () => selectTab("settings"), tabs.includes("settings"));
	useSessionShortcut("open-orchestrator", handleLeadAction, canOpenLead);

	useForkSessionMenuAvailable("project-tab-board", tabs.includes("board"));
	useForkSessionMenuAvailable("project-tab-map", tabs.includes("map"));
	useForkSessionMenuAvailable("project-tab-studio", tabs.includes("studio"));
	useForkSessionMenuAvailable("open-orchestrator", canOpenLead);

	usePageEscape({ enabled: activeTab === "board" || activeTab === "settings" });

	const projectMenuProps = useMemo<ProjectMenuProps>(
		() => ({
			header: {
				name: projectName,
				runningCount: counts?.running,
				needsYouCount: counts?.needsYou,
			},
			pinned,
			archivedCount,
			canCrew,
			hasPath: Boolean(workspace?.path),
			onNewSession: guest ? undefined : handleNewSession,
			onOpenLeadChat: guest ? undefined : handleLeadAction,
			onOpenBoard: () => selectTab("board"),
			onOpenMap: tabs.includes("map") ? () => selectTab("map") : undefined,
			onOpenStudio: tabs.includes("studio") ? () => selectTab("studio") : undefined,
			onOpenCrew: tabs.includes("crew") ? () => selectTab("crew") : undefined,
			onOpenArchive: () => void navigate({ to: "/archive", search: { project: projectId } }),
			onCopyPath: workspace?.path ? () => copyToClipboard(workspace.path) : undefined,
			onTogglePin: () => setProjectPinned(projectId, !pinned),
			onOpenSettings: () => selectTab("settings"),
			onRemoveProject: shell?.removeProject && workspace ? () => setConfirmRemove(true) : undefined,
		}),
		[
			archivedCount,
			canCrew,
			copyToClipboard,
			counts?.needsYou,
			counts?.running,
			guest,
			handleLeadAction,
			handleNewSession,
			navigate,
			pinned,
			projectId,
			projectName,
			selectTab,
			setProjectPinned,
			shell?.removeProject,
			tabs,
			workspace,
		],
	);

	const readoutText = counts
		? `${t("shell.project.readoutSessions", { count: counts.sessions })} · ${t("shell.project.readoutRunning", { count: counts.running })} · ${t("shell.project.readoutNeedsYou", { count: counts.needsYou })}`
		: null;

	const tabStrip = (
		<div role="tablist" aria-label={t("shell.project.tabsAria")} className="bhq-ptabs" data-testid="project-header-tabs">
			{tabs.map((tab) => {
				const selected = tab === activeTab;
				const shortcutId = projectTabShortcutId(tab);
				return (
					<Tooltip key={tab}>
						<TooltipTrigger asChild>
							<button
								type="button"
								role="tab"
								aria-selected={selected}
								data-project-tab-item={tab}
								data-testid={`project-tab-${tab}`}
								className="bhq-ptab"
								onClick={() => selectTab(tab)}
							>
								{shellMenuIcon(TAB_ICON_NAME[tab], TAB_ICON_CLASS)}
								<span>{t(TAB_LABEL_KEY[tab])}</span>
							</button>
						</TooltipTrigger>
						<TooltipContent side="bottom" shortcut={shortcutId}>
							{t(TAB_LABEL_KEY[tab])}
						</TooltipContent>
					</Tooltip>
				);
			})}
		</div>
	);

	const actions = (
		<div className="bhq-phd-actions" data-testid="project-header-actions">
			{!guest ? (
				<>
					<Tooltip>
						<TooltipTrigger asChild>
							<Button
								type="button"
								size="sm"
								variant="secondary"
								data-testid="project-header-lead-button"
								disabled={projectActions.isSpawning || projectActions.isProjectRestarting || projectActions.isProvisioning}
								onClick={handleLeadAction}
							>
								<span className="bhq-phd-lamp" data-state={orchestrator ? "live" : "off"} aria-hidden="true" />
								<span>
									{projectActions.isSpawning
										? t("shell.project.startingLead")
										: orchestrator
											? t("shell.project.openLeadChat")
											: t("shell.project.startLead")}
								</span>
							</Button>
						</TooltipTrigger>
						<TooltipContent side="bottom" shortcut={orchestrator ? "open-orchestrator" : undefined}>
							{orchestrator ? t("shell.project.openLeadChat") : t("shell.project.startLead")}
						</TooltipContent>
					</Tooltip>

					<Tooltip>
						<TooltipTrigger asChild>
							<Button
								type="button"
								size="sm"
								variant={quietPrimaryAction ? "secondary" : "primary"}
								data-testid="project-header-new-session"
								data-ao-target="new-chat"
								disabled={projectActions.isProjectRestarting || projectActions.isProvisioning}
								onClick={handleNewSession}
							>
								<Plus className="size-icon-sm" aria-hidden="true" />
								<span>{t("shell.project.newSession")}</span>
							</Button>
						</TooltipTrigger>
						<TooltipContent side="bottom" shortcut="new-session">
							{t("shell.project.newSession")}
						</TooltipContent>
					</Tooltip>
				</>
			) : null}

			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						type="button"
						size="icon-sm"
						variant="secondary"
						data-testid="project-header-menu-trigger"
						aria-label={t("shell.projectActions", { name: projectName })}
					>
						<Ellipsis className="size-icon-sm" aria-hidden="true" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" side="bottom" className={SHELL_MENU_WIDTH_CLASS}>
					<ShellDropdownMenuScope>
						<ProjectMenuItems {...projectMenuProps} />
					</ShellDropdownMenuScope>
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);

	return (
		<>
			<header
				className="bhq-phd"
				data-testid="shell-project-header"
				data-project-id={projectId}
				data-project-tab={activeTab}
				data-project-header-compact={compact ? "true" : "false"}
			>
				{compact ? (
					<div className="bhq-phd-top">
						<div className="bhq-phd-name-row">
							<h1 className="bhq-phd-title">{projectName}</h1>
							{tabStrip}
						</div>
						{actions}
					</div>
				) : (
					<>
						<div className="bhq-phd-top">
							<div className="bhq-phd-heading">
								<h1 className="bhq-phd-title">{projectName}</h1>
								<p className="bhq-phd-readout" data-testid="project-header-readout">
									{readoutText}
								</p>
							</div>
							{actions}
						</div>
						{tabStrip}
					</>
				)}
			</header>

			{toolbarSlot ? (
				<div className="bhq-phd-toolbar" data-testid="project-header-toolbar">
					{toolbarSlot}
				</div>
			) : null}

			<ConfirmDialog
				open={confirmStartLead}
				onOpenChange={setConfirmStartLead}
				title={t("shell.project.startLeadTitle", { name: projectName })}
				description={t("shell.project.startLeadBody")}
				confirmLabel={t("shell.project.startLead")}
				onConfirm={() => {
					setConfirmStartLead(false);
					projectActions.openOrchestrator();
				}}
			/>

			<ShellRemoveProjectDialog
				open={confirmRemove}
				onOpenChange={setConfirmRemove}
				workspace={workspace}
				crewJobs={crewJobs}
				onConfirm={() => {
					setConfirmRemove(false);
					if (workspace) {
						shell?.removeProject?.(workspace.id, workspace.kind === CLOUD_PROJECT_KIND);
					}
				}}
			/>
		</>
	);
}
