// Fork addition (Shell). The sharp-list sidebar frame: keeps upstream's
// SidebarRoot, [data-slot="sidebar-container"], [data-sidebar-brand], resize
// grip, SettingsSidebarNav, CreateProjectFlow mount, and keyboard order sync.

import { useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppShortcut } from "../../hooks/useAppShortcut";
import { usePlans } from "../../hooks/usePlans";
import { usePinSession, useUnpinSession } from "../../hooks/usePinSession";
import type { RemoteHost } from "../../hooks/useRemoteHosts";
import { useResizable } from "../../hooks/useResizable";
import { useUpdateStatus } from "../../hooks/useUpdateStatus";
import { isBotSession } from "../../lib/bots";
import { aoBridge } from "../../lib/bridge";
import { crewAvailable } from "../../lib/crew/crew-scope";
import { isLinuxPlatform, isMacPlatform } from "../../lib/platform";
import { plansEnabled } from "../../lib/plans/plans-flag";
import {
	projectTabFromPathname,
	readLastProjectTab,
	resolveProjectTab,
	writeLastProjectTab,
} from "../../lib/shell/project-tab-prefs";
import { pullRequestsWaitingOnYouCount } from "../../lib/shell/rollups";
import { useNeedsYouForWorkspaces } from "../../lib/shell/use-needs-you";
import { cn } from "../../lib/utils";
import { useSidebarOrderStore } from "../../stores/sidebar-order-store";
import { useUiStore } from "../../stores/ui-store";
import {
	isOrchestratorSession,
	newestActiveOrchestrator,
	STANDALONE_PROJECT_KIND,
	STANDALONE_WORKSPACE_ID,
	type WorkspaceSession,
	type WorkspaceSummary,
} from "../../types/workspace";
import { BuildInfoTooltip } from "../BuildInfoTooltip";
import { CreateProjectFlow, type CloneProjectInput, type CreateProjectInput } from "../CreateProjectFlow";
import { ResizeHandle } from "../ResizeHandle";
import { useSettingsPage } from "../SettingsDialog";
import { SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from "../Sidebar";
import { Pressable } from "../ui/pressable";
import {
	Sidebar as SidebarRoot,
	SidebarContent,
	SidebarFooter as SidebarFooterSlot,
	SidebarHeader,
	SidebarRail,
	useSidebar,
} from "../ui/sidebar";
import { useShellMaybe } from "../../lib/shell-context";
import { BrandWordmark } from "./BrandMark";
import { SessionArchiveConfirmHost, useConfirmedSessionArchive } from "./menus";
import { ProjectRows } from "./ProjectRows";
import { StandaloneSessionsSection } from "./SessionRows";
import { ForkSettingsSidebarFooter, ForkSettingsSidebarNav } from "./settings/ForkSettingsSidebarNav";
import { ShellAppMenuRuntime } from "./ShellAppMenuRuntime";
import { useCommandPaletteShortcutLabel } from "./ShellStrip";
import { SidebarFooter } from "./SidebarFooter";
import { SidebarMenu, type SidebarMenuItemId } from "./SidebarMenu";
import { ShellSidebarRail } from "./SidebarRail";
import "./shell.css";

/**
 * Counts running AO plans for the sidebar menu without waking external readers.
 */
export function useSidebarRunningPlansCount(enabled: boolean): number {
	const plansQuery = usePlans(undefined, { enabled, source: "ao" });
	return useMemo(
		() => (plansQuery.data ?? []).filter((p) => !p.older && p.state === "running").length,
		[plansQuery.data],
	);
}

export interface ShellSidebarProps {
	underTopbar?: boolean;
	topbarOffset?: "toolbar" | "titlebar" | "trafficLights" | "session";
	workspaceError?: string;
	workspaces: WorkspaceSummary[];
	remoteHosts?: RemoteHost[];
	onCreateRemoteProject: (hostId: string, input: CreateProjectInput) => Promise<void>;
	onInitializeRemoteProject: (hostId: string, path: string) => Promise<void>;
	onOpenRemoteProject?: (hostId: string, projectId: string) => void;
	onOpenRemoteOrchestrator?: (hostId: string, projectId: string) => void;
	onConfigureRemoteProject?: (hostId: string, projectId: string) => void;
	onRemoveRemoteProject?: (hostId: string, projectId: string) => void;
	onRetryRemoteHosts?: () => void;
	remoteWorkspaces?: WorkspaceSummary[];
	remoteFailedHostIds?: string[];
	onCloneProject: (input: CloneProjectInput) => Promise<void>;
	onCreateProject: (input: CreateProjectInput) => Promise<void>;
	onInitializeProject: (path: string) => Promise<void>;
	onRemoveProject: (projectId: string, cloud: boolean) => void;
	resizeAuxiliaryTargetRef?: RefObject<HTMLElement | null>;
	/** Optional slots filled in by subsequent shell slices. */
	projectsSlot?: ReactNode;
	sessionsSlot?: ReactNode;
	footerSlot?: ReactNode;
	railSlot?: ReactNode;
}

const centerPanelEdge = () => document.querySelector<HTMLElement>(".center-panel-surface");

export function ShellSidebar({
	underTopbar,
	topbarOffset = "toolbar",
	workspaceError,
	workspaces,
	remoteHosts,
	remoteWorkspaces,
	remoteFailedHostIds,
	onRetryRemoteHosts,
	onCloneProject,
	onCreateProject,
	onInitializeProject,
	onCreateRemoteProject,
	onInitializeRemoteProject,
	onRemoveProject,
	resizeAuxiliaryTargetRef,
	projectsSlot,
	sessionsSlot,
	footerSlot,
	railSlot,
}: ShellSidebarProps) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const params = useParams({ strict: false }) as { projectId?: string; sessionId?: string };
	const pathname = useRouterState({ select: (state) => state.location.pathname });
	const locationSearch = useRouterState({ select: (state) => state.location.search as Record<string, unknown> | undefined });
	const { state: sidebarState, isMobile, setOpen, toggleSidebar } = useSidebar();
	const settingsPage = useSettingsPage();
	const shell = useShellMaybe();
	const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
	const openGlobalSettings = useUiStore((s) => s.openGlobalSettings);
	const requestCreateProject = useUiStore((s) => s.requestCreateProject);
	const pinSession = usePinSession();
	const unpinSession = useUnpinSession();
	const {
		pendingSession: pendingArchiveSession,
		requestArchive: handleArchiveSession,
		cancelArchive,
		confirmArchive,
	} = useConfirmedSessionArchive();
	const updateStatus = useUpdateStatus();
	const searchShortcutLabel = useCommandPaletteShortcutLabel();
	const createProjectNonce = useUiStore((s) => s.createProjectNonce);
	const openCreateProjectRef = useRef<(() => void) | null>(null);
	const createCloudProjectNonce = useUiStore((s) => s.createCloudProjectNonce);
	const folderDropRequest = useUiStore((s) => s.folderDropRequest);
	const cloudSourceSignal = useMemo(
		() => (createCloudProjectNonce > 0 ? { source: "cloud" as const, nonce: createCloudProjectNonce } : null),
		[createCloudProjectNonce],
	);
	const [createHostId, setCreateHostId] = useState<string | undefined>(undefined);
	const resizeScopeRef = useRef<HTMLDivElement>(null);

	const isCollapsed = sidebarState === "collapsed" && !isMobile;
	const brandInTitlebar = isMacPlatform() || isLinuxPlatform();

	const activeProjectTab = useMemo(() => projectTabFromPathname(pathname), [pathname]);

	useEffect(() => {
		if (activeProjectTab) writeLastProjectTab(activeProjectTab.projectId, activeProjectTab.tab);
	}, [activeProjectTab]);

	const getResizeTargets = useCallback(() => {
		const scope = resizeScopeRef.current;
		return [
			scope?.querySelector<HTMLElement>('[data-slot="sidebar-gap"]') ?? null,
			scope?.querySelector<HTMLElement>('[data-slot="sidebar-container"]') ?? null,
			resizeAuxiliaryTargetRef?.current ?? null,
		];
	}, [resizeAuxiliaryTargetRef]);

	const { onPointerDown: onResizePointerDown, onDoubleClick: onResizeDoubleClick } = useResizable({
		cssVar: "--ao-sidebar-w",
		getCssTargets: getResizeTargets,
		storageKey: "ao-sidebar-w",
		defaultWidth: SIDEBAR_DEFAULT_WIDTH,
		min: SIDEBAR_MIN_WIDTH,
		max: SIDEBAR_MAX_WIDTH,
		edge: "right",
		reclampOnWindowResize: true,
		onExpand: () => setOpen(true),
	});

	const pendingCreatedProjectIds = useSidebarOrderStore((state) => state.pendingCreatedProjectIds);
	useLayoutEffect(() => {
		useSidebarOrderStore.getState().reconcileProjectOrder(workspaces.map((w) => w.id));
	}, [workspaces, pendingCreatedProjectIds]);

	const allWorkspaces = useMemo(
		() => [...workspaces, ...(remoteWorkspaces ?? [])],
		[workspaces, remoteWorkspaces],
	);
	const { items: needsYouItems, count: needsYouCount, crewJobsByProject } = useNeedsYouForWorkspaces(allWorkspaces);
	const pullRequestsCount = useMemo(() => pullRequestsWaitingOnYouCount(needsYouItems), [needsYouItems]);
	const existingProjectPaths = useMemo(
		() => workspaces.filter((w) => w.kind !== "cloud" && Boolean(w.path)).map((w) => w.path),
		[workspaces],
	);

	const showPlans = plansEnabled();
	const runningPlansCount = useSidebarRunningPlansCount(showPlans);

	const activeMenuItem: SidebarMenuItemId | "" = useMemo(() => {
		if (pathname === "/" || pathname === "") return "home";
		if (pathname === "/needs-you" || pathname.startsWith("/needs-you/")) return "needs";
		if (pathname === "/search" || pathname.startsWith("/search/")) return "search";
		if (pathname === "/plans" || pathname.startsWith("/plans/")) return "plans";
		if (pathname === "/pull-requests" || pathname.startsWith("/pull-requests/")) return "prs";
		if (pathname === "/automations" || pathname.startsWith("/automations/")) return "automations";
		if (pathname === "/artifacts" || pathname.startsWith("/artifacts/")) return "artifacts";
		return "";
	}, [pathname]);

	const usageActive = pathname === "/usage" || pathname.startsWith("/usage/");
	const onArchivePage = pathname === "/archive" || pathname.startsWith("/archive/");
	const archiveProjectParam =
		onArchivePage && typeof locationSearch?.project === "string" && locationSearch.project.length > 0
			? locationSearch.project
			: undefined;
	const archiveActive = onArchivePage && (!archiveProjectParam || archiveProjectParam === STANDALONE_WORKSPACE_ID);
	const sidebarActiveProjectId =
		activeProjectTab?.projectId ??
		(params.sessionId ? params.projectId : undefined) ??
		(archiveProjectParam && archiveProjectParam !== STANDALONE_WORKSPACE_ID ? archiveProjectParam : undefined);

	const goHome = useCallback(() => {
		settingsPage?.close();
		void navigate({ to: "/" });
	}, [navigate, settingsPage]);

	const goNeedsYou = useCallback(() => {
		settingsPage?.close();
		void navigate({ to: "/needs-you" });
	}, [navigate, settingsPage]);

	const goPlans = useCallback(() => {
		settingsPage?.close();
		void navigate({ to: "/plans" });
	}, [navigate, settingsPage]);

	const goPullRequests = useCallback(() => {
		void navigate({ to: "/pull-requests" });
	}, [navigate]);

	useAppShortcut("go-home", goHome);
	useAppShortcut("go-needs-you", goNeedsYou);
	useAppShortcut("go-plans", goPlans, showPlans);

	const openSearch = useCallback(() => {
		queueMicrotask(() => setCommandPaletteOpen(true));
	}, [setCommandPaletteOpen]);

	const standaloneWorkspace = useMemo(
		() => workspaces.find((w) => w.id === STANDALONE_WORKSPACE_ID),
		[workspaces],
	);

	const hasAnyProjectsOrQuick = useMemo(() => {
		if (workspaces.some((w) => w.kind !== STANDALONE_PROJECT_KIND && !w.standaloneAgent)) return true;
		return Boolean(standaloneWorkspace?.sessions.some((s) => !isOrchestratorSession(s) && !isBotSession(s)));
	}, [standaloneWorkspace, workspaces]);

	const handleOpenProject = useCallback(
		(ws: WorkspaceSummary) => {
			const preferred = resolveProjectTab(readLastProjectTab(ws.id), { canCrew: crewAvailable(ws) });
			const params = { projectId: ws.id };
			switch (preferred) {
				case "board":
					void navigate({ to: "/projects/$projectId", params });
					return;
				case "map":
					void navigate({ to: "/projects/$projectId/map", params });
					return;
				case "studio":
					void navigate({ to: "/projects/$projectId/studio", params });
					return;
				case "crew":
					void navigate({ to: "/projects/$projectId/crew/manage", params });
					return;
				case "settings":
					void navigate({ to: "/projects/$projectId/settings", params });
					return;
			}
		},
		[navigate],
	);

	const handleOpenProjectById = useCallback(
		(projectId: string) => {
			const ws = allWorkspaces.find((item) => item.id === projectId);
			if (ws) {
				handleOpenProject(ws);
				return;
			}
			void navigate({ to: "/projects/$projectId", params: { projectId } });
		},
		[allWorkspaces, handleOpenProject, navigate],
	);

	const handleOpenLeadChat = useCallback(
		(ws: WorkspaceSummary) => {
			const existing = newestActiveOrchestrator(ws.sessions);
			if (existing) {
				void navigate({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId: ws.id, sessionId: existing.id } });
				return;
			}
			void navigate({ to: "/projects/$projectId", params: { projectId: ws.id } });
		},
		[navigate],
	);

	const handlePinToggle = useCallback(
		(session: WorkspaceSession) => {
			if (session.isPinned) {
				unpinSession.mutate(session);
			} else {
				pinSession.mutate(session);
			}
		},
		[pinSession, unpinSession],
	);

	return (
		<>
			<SidebarRoot
				role="complementary"
				aria-label={t("common.sidebar")}
				collapsible="rail"
				resizeScopeRef={resizeScopeRef}
				data-telemetry-surface="sidebar"
				data-shell-sidebar="true"
				data-topbar-offset={underTopbar ? topbarOffset : undefined}
				className={cn(
					"sidebar-focusless pl-px border-transparent",
					!underTopbar ? "top-0 bottom-0" : "top-(--sidebar-chrome-offset) bottom-0 h-auto!",
				)}
			>
				<SidebarHeader className="gap-0 p-0 px-3 pt-2">
					<Pressable
						data-telemetry-id="sidebar.home"
						aria-label={t("shell.goHome")}
						className={cn(
							"group/brand flex w-full shrink-0 items-center gap-1.5 rounded-md px-0.5 pb-2 text-left",
							(brandInTitlebar || Boolean(settingsPage)) && "hidden",
						)}
						data-sidebar-brand=""
						onClick={goHome}
						type="button"
					>
						<span className="min-w-0 flex-1 truncate">
							<BuildInfoTooltip>
								<BrandWordmark />
							</BuildInfoTooltip>
						</span>
					</Pressable>
				</SidebarHeader>

				{settingsPage ? (
					<ForkSettingsSidebarNav collapsed={isCollapsed} layer={settingsPage} />
				) : isCollapsed ? (
					railSlot ?? (
						<ShellSidebarRail
							activeItem={activeMenuItem}
							activeProjectId={sidebarActiveProjectId}
							needsYouCount={needsYouCount}
							pullRequestsCount={pullRequestsCount}
							crewJobsByProject={crewJobsByProject}
							plansEnabled={showPlans}
							runningPlansCount={runningPlansCount}
							workspaces={workspaces}
							onHome={goHome}
							onNeedsYou={goNeedsYou}
							onSearch={openSearch}
							onPlans={() => void navigate({ to: "/plans" })}
							onPullRequests={goPullRequests}
							onAutomations={() => void navigate({ to: "/automations" })}
							onArtifacts={() => void navigate({ to: "/artifacts" })}
							onSelectProject={handleOpenProjectById}
							onOpenSettings={() => openGlobalSettings()}
						/>
					)
				) : (
					<SidebarContent className="gap-0 overflow-hidden px-0 pb-2 pt-1">
						<SidebarMenu
							activeItem={activeMenuItem}
							searchShortcut={searchShortcutLabel}
							needsYouCount={needsYouCount}
							plansEnabled={showPlans}
							runningPlansCount={runningPlansCount}
							pullRequestsCount={pullRequestsCount}
							onHome={goHome}
							onNeedsYou={goNeedsYou}
							onSearch={openSearch}
							onPlans={() => void navigate({ to: "/plans" })}
							onPullRequests={goPullRequests}
							onAutomations={() => void navigate({ to: "/automations" })}
							onArtifacts={() => void navigate({ to: "/artifacts" })}
						/>
						{projectsSlot ?? (
							<ProjectRows
								workspaces={workspaces}
								workspaceError={workspaceError}
								activeProjectId={sidebarActiveProjectId}
								activeSessionId={params.sessionId}
								remoteHosts={remoteHosts}
								remoteWorkspaces={remoteWorkspaces}
								remoteFailedHostIds={remoteFailedHostIds}
								onRetryRemoteHosts={onRetryRemoteHosts}
								onAddProject={() => (openCreateProjectRef.current ? openCreateProjectRef.current() : requestCreateProject())}
								onOpenProject={handleOpenProject}
								onOpenBoard={(projectId) => void navigate({ to: "/projects/$projectId", params: { projectId } })}
								onOpenOrchestrator={handleOpenLeadChat}
								onOpenSession={(projectId, sessionId) =>
									void navigate({ to: "/projects/$projectId/sessions/$sessionId", params: { projectId, sessionId } })
								}
								onRemoveProject={onRemoveProject}
								onPinSession={handlePinToggle}
								onArchiveSession={handleArchiveSession}
							/>
						)}
						{sessionsSlot ?? (
							!workspaceError ? (
								<StandaloneSessionsSection
									workspace={standaloneWorkspace}
									activeSessionId={params.sessionId}
									showArchive={hasAnyProjectsOrQuick}
									archiveActive={archiveActive}
									onSelectSession={(sessionId) => void navigate({ to: "/sessions/$sessionId", params: { sessionId } })}
									onOpenArchive={() => void navigate({ to: "/archive", search: { project: STANDALONE_WORKSPACE_ID } })}
									onPinToggle={handlePinToggle}
									onArchive={handleArchiveSession}
								/>
							) : null
						)}
					</SidebarContent>
				)}

				{!isCollapsed ? (
					settingsPage ? (
						<SidebarFooterSlot className="gap-0 border-t border-border p-0 px-2 py-[6px]">
							<ForkSettingsSidebarFooter
								status={updateStatus}
								onRequestInstall={() => void aoBridge.updates.install()}
							/>
						</SidebarFooterSlot>
					) : (
						<SidebarFooterSlot className="gap-0 border-t border-border p-0 py-[6px]">
							{footerSlot ?? (
								<SidebarFooter
									daemonState={shell?.daemonStatus.state}
									usageActive={usageActive}
									onOpenSettings={() => openGlobalSettings()}
									onOpenUsage={() => void navigate({ to: "/usage" })}
									onOpenConnectMobile={() => openGlobalSettings("mobile", { startPairing: true })}
								/>
							)}
						</SidebarFooterSlot>
					)
				) : null}

				<ResizeHandle
					className="group-data-[state=collapsed]:hidden"
					edge={centerPanelEdge}
					onDoubleClick={onResizeDoubleClick}
					onPointerDown={onResizePointerDown}
					side="right"
				/>
				<SidebarRail onClick={toggleSidebar} />
			</SidebarRoot>

			{/* Always mounted so createProjectNonce, cloud nonce, and folder drops keep working. */}
			<ShellAppMenuRuntime
				needsYouCount={needsYouCount}
				plansOn={showPlans}
				onNewProject={() => (openCreateProjectRef.current ? openCreateProjectRef.current() : requestCreateProject())}
			/>
			<CreateProjectFlow
				mode="choose"
				droppedPath={folderDropRequest}
				existingProjectPaths={existingProjectPaths}
				remoteHosts={remoteHosts}
				hostId={createHostId}
				onSelectHost={setCreateHostId}
				onDismiss={() => setCreateHostId(undefined)}
				onCloneProject={onCloneProject}
				onCreateProject={createHostId ? (input) => onCreateRemoteProject(createHostId, input) : onCreateProject}
				onInitializeProject={createHostId ? (path) => onInitializeRemoteProject(createHostId, path) : onInitializeProject}
				onOpenExistingProject={(path) => {
					const found = workspaces.find((w) => w.path === path);
					if (found) void navigate({ to: "/projects/$projectId", params: { projectId: found.id } });
				}}
				openSignal={createProjectNonce}
				sourceSignal={cloudSourceSignal}
			>
				{({ choosePath }) => {
					openCreateProjectRef.current = choosePath;
					return null;
				}}
			</CreateProjectFlow>
			<SessionArchiveConfirmHost
				session={pendingArchiveSession}
				onCancel={cancelArchive}
				onConfirm={confirmArchive}
			/>
		</>
	);
}
