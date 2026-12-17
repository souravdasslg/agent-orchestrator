// Fork addition (Shell). Full-page Archive view across all projects, a single
// project, or Quick sessions, with search, keyboard navigation, restore, and
// confirmed permanent deletion.

import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type KeyboardEvent as ReactKeyboardEvent,
	type MouseEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
	Archive,
	Check,
	ChevronRight,
	ChevronsUpDown,
	FolderGit2,
	GitBranch,
	GitMerge,
	GitPullRequest,
	GitPullRequestClosed,
	Layers,
	Loader2,
	MessageSquare,
	RotateCcw,
	Search,
	Trash2,
	X,
} from "@/components/app-icons";
import { useRestoreSession } from "../../hooks/useRestoreSession";
import { useWorkspaceQuery, workspaceQueryKey } from "../../hooks/useWorkspaceQuery";
import { useClockNowMs } from "../../lib/format-time";
import {
	gridNavigationTarget,
	isGridNavigationKey,
	measureGridColumns,
	type GridNavigationKey,
} from "../../lib/grid-navigation";
import { projectNavigateTarget, sessionNavigateTarget } from "../../lib/navigate-to-session";
import { isMacPlatform } from "../../lib/platform";
import { sessionBranchPresentation } from "../../lib/session-branch";
import { recordManualWorkerOpen } from "../../lib/session-management-telemetry";
import {
	archiveOutcome,
	collectArchiveData,
	filterArchivedSessions,
	formatArchiveAge,
	groupArchivedByRecency,
	type ArchiveTimeGroupId,
} from "../../lib/shell/archive-helpers";
import { takePendingArchiveQuery } from "../../lib/shell/archive-navigation";
import {
	isEditableElement,
	isOverlayLayerOpen,
	navigateBackOrHome,
	usePageEscape,
	type PageEscapeRouter,
} from "../../lib/shell/page-escape";
import { writeLastProjectTab } from "../../lib/shell/project-tabs";
import { useSessionContentExpired } from "../../stores/content-expired-sessions-store";
import { STANDALONE_WORKSPACE_ID, type WorkspaceSession, type WorkspaceSummary } from "../../types/workspace";
import { AgentAvatar } from "../AgentAvatar";
import { BridgeHorizon } from "../fork/BridgeHorizon";
import { BridgePanel } from "../fork/BridgePanel";
import { RestoreUnavailableDialog } from "../RestoreUnavailableDialog";
import { DeleteArchivedSessionDialog } from "../SessionsBoardAdapters";
import { Button } from "../ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import "./archive-page.css";
import "./session-header.css";

const EMPTY_WORKSPACES: WorkspaceSummary[] = [];
const ESC_KEY_LABEL = "esc";

const GROUP_LABEL_KEY = {
	today: "shell.archive.groupToday",
	thisWeek: "shell.archive.groupThisWeek",
	older: "shell.archive.groupOlder",
} as const satisfies Record<ArchiveTimeGroupId, string>;

const OUTCOME_LABEL_KEY = {
	merged: "shell.archive.statusMerged",
	closed: "shell.archive.statusClosed",
	terminated: "shell.archive.statusTerminated",
} as const;

function ArchiveCard({
	session,
	active,
	showProjectName,
	isRestoring,
	isRestoreDisabled,
	restoreError,
	nowMs,
	onSelect,
	onOpen,
	onRestore,
	onRequestDelete,
}: {
	session: WorkspaceSession;
	active: boolean;
	showProjectName: boolean;
	isRestoring: boolean;
	isRestoreDisabled: boolean;
	restoreError?: string;
	nowMs: number;
	onSelect: () => void;
	onOpen: () => void;
	onRestore: (event: MouseEvent<HTMLButtonElement>) => void;
	onRequestDelete: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
	const { t } = useTranslation();
	const contentExpired = useSessionContentExpired(session.cloud ? session.id : undefined);
	const branch = sessionBranchPresentation(session).branch;
	const outcome = archiveOutcome(session);
	const age = formatArchiveAge(session.updatedAt, nowMs);
	const canRestore = !contentExpired && !session.movedTo && !session.cloud?.movedAway;
	const canDelete = !session.cloud;
	const primaryLabel =
		branch ||
		(showProjectName
			? session.workspaceId === STANDALONE_WORKSPACE_ID
				? t("shell.archive.quickSessions")
				: session.workspaceName
			: "");

	const prIcon =
		outcome.pr?.state === "merged" ? (
			<GitMerge className="bhq-arch-card-meta-icon size-icon-xs" aria-hidden="true" />
		) : outcome.pr?.state === "closed" ? (
			<GitPullRequestClosed className="bhq-arch-card-meta-icon size-icon-xs" aria-hidden="true" />
		) : outcome.pr ? (
			<GitPullRequest className="bhq-arch-card-meta-icon size-icon-xs" aria-hidden="true" />
		) : null;

	return (
		<div
			role="gridcell"
			aria-selected={active}
			className="bhq-arch-card"
			data-archive-card={session.id}
			data-active={active ? "true" : undefined}
			data-testid={`archive-card-${session.id}`}
			onMouseEnter={onSelect}
		>
			<button
				type="button"
				className="bhq-arch-card-trigger"
				data-testid={`archive-open-${session.id}`}
				onFocus={onSelect}
				onClick={onOpen}
			>
				<div className="bhq-arch-card-top">
					<AgentAvatar provider={session.provider} className="size-icon-md shrink-0" />
					<span className="bhq-arch-card-title">{session.title || session.id}</span>
				</div>
				<div className="bhq-arch-card-meta">
					{branch ? <GitBranch className="bhq-arch-card-meta-icon size-icon-xs" aria-hidden="true" /> : null}
					<span className="bhq-arch-card-branch">
						{showProjectName && branch && session.workspaceName && session.workspaceId !== STANDALONE_WORKSPACE_ID
							? `${session.workspaceName} · ${branch}`
							: primaryLabel}
					</span>
					{outcome.pr ? (
						<span className="bhq-arch-card-pr">
							{prIcon}
							<span>#{outcome.pr.number}</span>
						</span>
					) : null}
					<span className="bhq-arch-card-status" data-outcome={outcome.kind}>
						{t(OUTCOME_LABEL_KEY[outcome.kind])}
					</span>
					{age ? <span className="bhq-arch-card-age">{age}</span> : null}
				</div>
			</button>

			<div className="bhq-arch-card-actions">
				{canRestore ? (
					<Button
						type="button"
						size="sm"
						variant="primary"
						data-testid={`archive-restore-${session.id}`}
						aria-label={t("shell.restoreNamed", { title: session.title || session.id })}
						disabled={isRestoreDisabled}
						onClick={onRestore}
					>
						{isRestoring ? (
							<Loader2 className="size-icon-xs animate-spin" aria-hidden="true" />
						) : (
							<RotateCcw className="size-icon-xs" aria-hidden="true" />
						)}
						<span>{isRestoring ? t("shell.session.archived.restoring") : t("shell.session.archived.restore")}</span>
					</Button>
				) : null}
				{canDelete ? (
					<Button
						type="button"
						size="icon-sm"
						variant="destructive-ghost"
						data-testid={`archive-delete-${session.id}`}
						aria-label={t("shell.deleteSessionNamed", { title: session.title || session.id })}
						disabled={isRestoreDisabled || isRestoring}
						onClick={onRequestDelete}
					>
						<Trash2 className="size-icon-sm" aria-hidden="true" />
					</Button>
				) : null}
			</div>

			{restoreError ? (
				<p role="alert" className="bhq-arch-card-error" data-testid={`archive-restore-error-${session.id}`}>
					{restoreError}
				</p>
			) : null}
		</div>
	);
}

export function ArchivePage({ projectId }: { projectId?: string }) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const router = useRouter({ warn: false });
	const queryClient = useQueryClient();
	const workspaceQuery = useWorkspaceQuery();
	const restoreSessionById = useRestoreSession();
	const isMac = isMacPlatform();
	const modKey = isMac ? "⌘" : "Ctrl+";
	const backspaceKey = isMac ? "⌫" : "Backspace";

	const [query, setQuery] = useState(() => takePendingArchiveQuery() ?? "");
	const [activeState, setActiveState] = useState<{ id?: string; index: number }>({ index: 0 });
	const [restoringSessionId, setRestoringSessionId] = useState<string | undefined>();
	const [restoreErrors, setRestoreErrors] = useState<Record<string, string>>({});
	const [restoreUnavailableSession, setRestoreUnavailableSession] = useState<WorkspaceSession | undefined>();
	const [deleteTarget, setDeleteTarget] = useState<WorkspaceSession | undefined>();

	const pageRef = useRef<HTMLElement>(null);
	const searchInputRef = useRef<HTMLInputElement>(null);
	const firstGridRef = useRef<HTMLDivElement>(null);
	const scrollToActiveRef = useRef(false);
	const restoreGenerationRef = useRef(0);

	const workspaces = workspaceQuery.data ?? EMPTY_WORKSPACES;
	const archive = useMemo(() => collectArchiveData(workspaces, projectId), [workspaces, projectId]);
	const filteredSessions = useMemo(
		() => filterArchivedSessions(archive.scopedSessions, query),
		[archive.scopedSessions, query],
	);
	const nowMs = useClockNowMs(filteredSessions.length > 0, 60_000);
	const groups = useMemo(() => groupArchivedByRecency(filteredSessions, nowMs), [filteredSessions, nowMs]);
	const orderedSessions = useMemo(() => groups.flatMap((group) => group.sessions), [groups]);
	const sessionIndexById = useMemo(
		() => new Map(orderedSessions.map((session, index) => [session.id, index])),
		[orderedSessions],
	);

	const activeIndex = useMemo(() => {
		if (orderedSessions.length === 0) return -1;
		if (activeState.id) {
			const found = orderedSessions.findIndex((session) => session.id === activeState.id);
			if (found >= 0) return found;
		}
		return Math.min(Math.max(activeState.index, 0), orderedSessions.length - 1);
	}, [activeState.id, activeState.index, orderedSessions]);

	const activeSession = activeIndex >= 0 ? orderedSessions[activeIndex] : undefined;

	useEffect(() => {
		const pending = takePendingArchiveQuery();
		if (pending !== undefined) setQuery(pending);
		setActiveState({ index: 0 });
		restoreGenerationRef.current += 1;
		setRestoringSessionId(undefined);
		setRestoreErrors({});
	}, [projectId]);

	useEffect(() => () => {
		restoreGenerationRef.current += 1;
	}, []);

	useLayoutEffect(() => {
		if (!scrollToActiveRef.current || !activeSession) return;
		scrollToActiveRef.current = false;
		const cards = pageRef.current?.querySelectorAll<HTMLElement>("[data-archive-card]");
		const card = cards ? Array.from(cards).find((el) => el.dataset.archiveCard === activeSession.id) : undefined;
		card?.scrollIntoView({ block: "nearest", inline: "nearest" });
	});

	usePageEscape();

	const isQuickScope = projectId === STANDALONE_WORKSPACE_ID;
	const isAllScope = !projectId;
	const scopeLabel = isAllScope
		? t("shell.archive.allProjects")
		: isQuickScope
			? t("shell.archive.quickSessions")
			: (archive.activeProject?.name ?? projectId);

	const breadcrumbParentLabel = isAllScope
		? t("shell.menu.home")
		: isQuickScope
			? t("shell.archive.quickSessions")
			: scopeLabel;

	const handleBreadcrumbBack = useCallback(() => {
		if (!projectId || projectId === STANDALONE_WORKSPACE_ID) {
			void navigate({ to: "/" });
			return;
		}
		writeLastProjectTab(projectId, "board");
		void navigate(projectNavigateTarget(projectId));
	}, [navigate, projectId]);

	const handleScopeChange = useCallback(
		(nextProject?: string) => {
			setActiveState({ index: 0 });
			void navigate({
				to: "/archive",
				search: nextProject ? { project: nextProject } : {},
				replace: true,
			});
		},
		[navigate],
	);

	const openSession = useCallback(
		(session: WorkspaceSession) => {
			if (session.kind === "worker") recordManualWorkerOpen(session.id, session.hostId);
			void navigate(sessionNavigateTarget(session.workspaceId, session.id, session.hostId));
		},
		[navigate],
	);

	const restoreSession = useCallback(
		async (session: WorkspaceSession) => {
			if (restoringSessionId || session.movedTo || session.cloud?.movedAway) return;
			const generation = restoreGenerationRef.current;
			const stillHere = () => generation === restoreGenerationRef.current;
			setRestoringSessionId(session.id);
			setRestoreErrors((current) => {
				if (!(session.id in current)) return current;
				const next = { ...current };
				delete next[session.id];
				return next;
			});
			try {
				const result = await restoreSessionById(session.id, session.hostId);
				if (!stillHere()) return;
				if (result.status === "success") {
					void navigate(sessionNavigateTarget(session.workspaceId, session.id, session.hostId));
					return;
				}
				if (result.status === "not_resumable") {
					setRestoreUnavailableSession(session);
					return;
				}
				setRestoreErrors((current) => ({ ...current, [session.id]: result.message }));
			} finally {
				if (stillHere()) setRestoringSessionId(undefined);
			}
		},
		[navigate, restoreSessionById, restoringSessionId],
	);

	const moveSelection = useCallback(
		(key: GridNavigationKey) => {
			if (activeIndex < 0 || orderedSessions.length === 0) return;
			const last = orderedSessions.length - 1;
			let nextIndex: number;
			if (key === "ArrowRight") {
				nextIndex = Math.min(last, activeIndex + 1);
			} else if (key === "ArrowLeft") {
				nextIndex = Math.max(0, activeIndex - 1);
			} else {
				const columns = Math.max(1, measureGridColumns(firstGridRef.current));
				nextIndex = gridNavigationTarget(key, activeIndex, orderedSessions.length, columns, 2);
			}
			if (nextIndex < 0 || nextIndex === activeIndex) return;
			scrollToActiveRef.current = true;
			setActiveState({ id: orderedSessions[nextIndex]?.id, index: nextIndex });
		},
		[activeIndex, orderedSessions],
	);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
			if (isOverlayLayerOpen() || deleteTarget || restoreUnavailableSession) return;
			const target = event.target;
			const inSearchInput = target === searchInputRef.current;
			if (!inSearchInput && isEditableElement(target)) return;

			const mod = isMac ? event.metaKey : event.ctrlKey;
			const plain = !event.altKey && !event.ctrlKey && !event.metaKey;

			if (isGridNavigationKey(event.key) && plain && !event.shiftKey) {
				if (inSearchInput && (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End")) {
					return;
				}
				if (orderedSessions.length > 0) {
					event.preventDefault();
					moveSelection(event.key);
				}
				return;
			}

			if (event.key === "Enter" && !event.shiftKey && !event.altKey && activeSession) {
				const onButton = target instanceof Element && Boolean(target.closest("button, a[href]"));
				if (onButton && !mod) return;
				event.preventDefault();
				if (mod) void restoreSession(activeSession);
				else openSession(activeSession);
				return;
			}

			if (event.key === "Backspace" && mod && !event.shiftKey && !event.altKey && activeSession) {
				if (inSearchInput && searchInputRef.current && (searchInputRef.current.selectionStart !== 0 || searchInputRef.current.selectionEnd !== 0)) {
					return;
				}
				if (!activeSession.cloud && !restoringSessionId) {
					event.preventDefault();
					setDeleteTarget(activeSession);
				}
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [
		activeSession,
		deleteTarget,
		isMac,
		moveSelection,
		openSession,
		orderedSessions.length,
		restoreSession,
		restoreUnavailableSession,
		restoringSessionId,
	]);

	const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
		if (event.key !== "Escape" || event.nativeEvent.isComposing || event.keyCode === 229) return;
		if (isOverlayLayerOpen()) return;
		event.preventDefault();
		if (query.length > 0) {
			setQuery("");
			setActiveState({ index: 0 });
			return;
		}
		searchInputRef.current?.blur();
		if (router) navigateBackOrHome(router as PageEscapeRouter);
	};

	const readoutParts = [
		t("shell.project.readoutSessions", { count: filteredSessions.length }),
		scopeLabel,
		...(!isAllScope || query.trim().length > 0
			? [t("shell.archive.inAll", { count: archive.totalCount })]
			: []),
	];

	const scopeIcon = isAllScope ? (
		<Layers className="size-icon-sm shrink-0 text-muted-foreground" aria-hidden="true" />
	) : isQuickScope ? (
		<MessageSquare className="size-icon-sm shrink-0 text-muted-foreground" aria-hidden="true" />
	) : (
		<FolderGit2 className="size-icon-sm shrink-0 text-muted-foreground" aria-hidden="true" />
	);

	const showLoading = !workspaceQuery.isSuccess && !workspaceQuery.isError;
	const hasSearch = query.trim().length > 0;

	return (
		<main
			ref={pageRef}
			className="bhq-arch-page"
			data-testid="shell-archive"
			data-archive-project={projectId ?? ""}
		>
			<BridgeHorizon />
			<div className="bhq-arch-scroll">
				<div className="bhq-arch-col">
					<nav aria-label={t("common.breadcrumb")} className="bhq-crumb" data-testid="archive-crumb">
						<button
							type="button"
							className="bhq-crumb-parent"
							data-testid="archive-crumb-parent"
							onClick={handleBreadcrumbBack}
						>
							{breadcrumbParentLabel}
						</button>
						<ChevronRight className="bhq-crumb-sep size-icon-xs" aria-hidden="true" />
						<span className="bhq-crumb-current" aria-current="page">
							{t("shell.archive.title")}
						</span>
					</nav>

					<header className="bhq-arch-hd">
						<h1 className="bhq-arch-title">{t("shell.archive.title")}</h1>
						<p className="bhq-arch-rd" data-testid="archive-readout">
							{readoutParts.join(" · ")}
						</p>
					</header>

					<div className="bhq-arch-toolbar">
						<div className="bhq-arch-search">
							<Search className="bhq-arch-search-icon size-icon-sm" aria-hidden="true" />
							<input
								ref={searchInputRef}
								type="search"
								className="bhq-arch-search-input"
								data-testid="archive-search-input"
								aria-label={t("shell.archive.searchPlaceholder")}
								placeholder={t("shell.archive.searchPlaceholder")}
								value={query}
								onChange={(event) => {
									setQuery(event.target.value);
									setActiveState({ index: 0 });
								}}
								onKeyDown={handleSearchKeyDown}
							/>
							{query.length > 0 ? (
								<Button
									type="button"
									size="icon-xs"
									variant="quiet"
									data-testid="archive-search-clear"
									aria-label={t("shell.archive.clearSearch")}
									onClick={() => {
										setQuery("");
										setActiveState({ index: 0 });
										searchInputRef.current?.focus();
									}}
								>
									<X className="size-icon-xs" aria-hidden="true" />
								</Button>
							) : null}
						</div>

						<DropdownMenu>
							<DropdownMenuTrigger asChild>
								<Button
									type="button"
									size="sm"
									variant="secondary"
									className="bhq-arch-scope-btn"
									data-testid="archive-scope-trigger"
									aria-label={t("shell.archive.scopeAria")}
								>
									<span className="bhq-arch-scope-label">
										{scopeIcon}
										<span className="truncate">{scopeLabel}</span>
									</span>
									<ChevronsUpDown className="size-icon-sm shrink-0 text-muted-foreground" aria-hidden="true" />
								</Button>
							</DropdownMenuTrigger>
							<DropdownMenuContent
								align="start"
								className="bhq-arch-scope-menu"
								data-testid="archive-scope-menu"
							>
								<DropdownMenuItem
									data-archive-scope="all"
									onSelect={() => handleScopeChange(undefined)}
								>
									<Layers className="size-icon-sm shrink-0" aria-hidden="true" />
									<span className="truncate">{t("shell.archive.allProjects")}</span>
									<span className="bhq-arch-scope-count">{archive.totalCount}</span>
									{isAllScope ? (
										<Check className="bhq-arch-scope-check size-icon-xs shrink-0" aria-hidden="true" />
									) : null}
								</DropdownMenuItem>

								{archive.projects.length > 0 ? <DropdownMenuSeparator /> : null}
								{archive.projects.map((project) => {
									const selected = projectId === project.id;
									return (
										<DropdownMenuItem
											key={project.id}
											data-archive-scope={project.id}
											onSelect={() => handleScopeChange(project.id)}
										>
											<FolderGit2 className="size-icon-sm shrink-0" aria-hidden="true" />
											<span className="truncate">{project.name}</span>
											<span className="bhq-arch-scope-count">{project.count}</span>
											{selected ? (
												<Check className="bhq-arch-scope-check size-icon-xs shrink-0" aria-hidden="true" />
											) : null}
										</DropdownMenuItem>
									);
								})}

								<DropdownMenuSeparator />
								<DropdownMenuItem
									data-archive-scope={STANDALONE_WORKSPACE_ID}
									onSelect={() => handleScopeChange(STANDALONE_WORKSPACE_ID)}
								>
									<MessageSquare className="size-icon-sm shrink-0" aria-hidden="true" />
									<span className="truncate">{t("shell.archive.quickSessions")}</span>
									<span className="bhq-arch-scope-count">{archive.quickCount}</span>
									{isQuickScope ? (
										<Check className="bhq-arch-scope-check size-icon-xs shrink-0" aria-hidden="true" />
									) : null}
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>

						<span className="bhq-arch-spacer" aria-hidden="true" />

						<div className="bhq-arch-hints" aria-hidden="true" data-testid="archive-hints">
							<span className="bhq-arch-hint">
								<kbd className="bhq-arch-k">↵</kbd>
								<span>{t("shell.archive.hintOpen")}</span>
							</span>
							<span className="bhq-arch-hint">
								<kbd className="bhq-arch-k">{`${modKey}↵`}</kbd>
								<span>{t("shell.archive.hintRestore")}</span>
							</span>
							<span className="bhq-arch-hint">
								<kbd className="bhq-arch-k">{`${modKey}${backspaceKey}`}</kbd>
								<span>{t("shell.archive.hintDelete")}</span>
							</span>
							<span className="bhq-arch-hint">
								<kbd className="bhq-arch-k">{ESC_KEY_LABEL}</kbd>
								<span>{t("shell.archive.hintBack")}</span>
							</span>
						</div>
					</div>

					{workspaceQuery.isError ? (
						<BridgePanel className="bhq-arch-empty" faceClassName="bhq-arch-empty-face">
							<p role="alert" className="bhq-arch-empty-body">
								{t("shell.couldNotLoadSessions")}
							</p>
						</BridgePanel>
					) : showLoading ? (
						<BridgePanel className="bhq-arch-empty" faceClassName="bhq-arch-empty-face">
							<Loader2 className="size-icon-md animate-spin text-muted-foreground" aria-hidden="true" />
							<p role="status" className="bhq-arch-empty-body">
								{t("shell.archive.loading")}
							</p>
						</BridgePanel>
					) : orderedSessions.length === 0 ? (
						<BridgePanel
							className="bhq-arch-empty"
							faceClassName="bhq-arch-empty-face"
							data-testid="archive-empty"
						>
							<Archive className="size-icon-display text-muted-foreground" aria-hidden="true" />
							<h2 className="bhq-arch-empty-title">
								{hasSearch ? t("shell.archive.emptySearchTitle") : t("shell.archive.emptyTitle")}
							</h2>
							<p className="bhq-arch-empty-body">
								{hasSearch
									? t("shell.archive.emptySearchBody", { scope: scopeLabel, query: query.trim() })
									: t("shell.archive.emptyBody")}
							</p>
							{hasSearch ? (
								<Button
									type="button"
									size="sm"
									variant="secondary"
									data-testid="archive-empty-clear-search"
									onClick={() => {
										setQuery("");
										setActiveState({ index: 0 });
									}}
								>
									{t("shell.archive.clearSearch")}
								</Button>
							) : !isAllScope && archive.totalCount > 0 ? (
								<Button
									type="button"
									size="sm"
									variant="secondary"
									data-testid="archive-empty-show-all"
									onClick={() => handleScopeChange(undefined)}
								>
									{t("shell.archive.showAllProjects")}
								</Button>
							) : null}
						</BridgePanel>
					) : (
						<div
							className="bhq-arch-groups"
							role="grid"
							aria-label={t("shell.archive.listAria")}
							data-testid="archive-grid"
						>
							{groups.map((group, groupIdx) => (
								<section key={group.id} data-archive-group={group.id}>
									<h2 className="bhq-arch-group-label">
										<span>{t(GROUP_LABEL_KEY[group.id])}</span>
										<span className="bhq-arch-group-count">{group.sessions.length}</span>
									</h2>
									<div
										ref={groupIdx === 0 ? firstGridRef : undefined}
										className="bhq-arch-grid"
										role="row"
									>
										{group.sessions.map((session) => {
											const flatIndex = sessionIndexById.get(session.id) ?? 0;
											return (
												<ArchiveCard
													key={session.id}
													session={session}
													active={session.id === activeSession?.id}
													showProjectName={isAllScope}
													isRestoring={restoringSessionId === session.id}
													isRestoreDisabled={restoringSessionId !== undefined}
													restoreError={restoreErrors[session.id]}
													nowMs={nowMs}
													onSelect={() => setActiveState({ id: session.id, index: flatIndex })}
													onOpen={() => openSession(session)}
													onRestore={(event) => {
														event.stopPropagation();
														void restoreSession(session);
													}}
													onRequestDelete={(event) => {
														event.stopPropagation();
														setDeleteTarget(session);
													}}
												/>
											);
										})}
									</div>
								</section>
							))}
						</div>
					)}
				</div>
			</div>

			{deleteTarget ? (
				<DeleteArchivedSessionDialog
					open={true}
					session={deleteTarget}
					onOpenChange={(next) => {
						if (!next) setDeleteTarget(undefined);
					}}
				/>
			) : null}

			{restoreUnavailableSession ? (
				<RestoreUnavailableDialog
					open={true}
					session={restoreUnavailableSession}
					hostId={restoreUnavailableSession.hostId}
					onOpenChange={(next) => {
						if (!next) setRestoreUnavailableSession(undefined);
					}}
					onRecreated={async (newSessionId) => {
						await queryClient.invalidateQueries({ queryKey: workspaceQueryKey });
						if (newSessionId) {
							void navigate(
								sessionNavigateTarget(
									restoreUnavailableSession.workspaceId,
									newSessionId,
									restoreUnavailableSession.hostId,
								),
							);
						}
					}}
				/>
			) : null}
		</main>
	);
}

