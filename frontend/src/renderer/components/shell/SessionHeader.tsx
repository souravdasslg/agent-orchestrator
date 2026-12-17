// Fork addition (Shell). Unified header for standard sessions and crew sessions:
// breadcrumb, title, meta row (agent, model, branch, PR, status + age), live
// Chat | Terminal switch, Open in editor, unified session menu, Details toggle.

import { hashKey, type InfiniteData, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
	Check,
	CircleX,
	Ellipsis,
	ExternalLink,
	GitBranch,
	GitPullRequest,
	LoaderCircle,
	MessageSquare,
	PanelRight,
	SpinningIcon,
	Terminal,
} from "@/components/app-icons";
import type { OpenTargetId } from "../../../shared/editor-handoff";
import { useAppMenuAction, useSessionMenuAvailable } from "../../hooks/useAppMenuCommand";
import { useSessionShortcut } from "../../hooks/useAppShortcut";
import { conversationQueryKey } from "../../hooks/useConversation";
import { useArchiveCrewJob, useRenameCrewJob } from "../../hooks/useCrew";
import { useEditorHandoffState, useOpenSessionTarget } from "../../hooks/useEditorHandoff";
import { agentLabel } from "../../lib/agent-options";
import { formatTimeTerse, useClockNowMs } from "../../lib/format-time";
import { projectNavigateTarget, sessionNavigateTarget } from "../../lib/navigate-to-session";
import { openPR } from "../../lib/pr-tabs";
import { isSessionRowWorking } from "../../lib/session-presentation";
import { classifySessionNeedsYou, sessionTimestamp } from "../../lib/shell/needs-you";
import { usePageEscape } from "../../lib/shell/page-escape";
import { writeLastProjectTab } from "../../lib/shell/project-tabs";
import { isArchivedSession } from "../../lib/standalone-archive";
import { inspectorIsOpen, useUiStore } from "../../stores/ui-store";
import type { CrewJob, CrewMember } from "../../types/crew";
import {
	canArchiveWorkerSession,
	CLOUD_PROJECT_KIND,
	isOrchestratorSession,
	isScratchpadWorkspace,
	primaryPR,
	resolveNextNavigationAfterSessionKill,
	STANDALONE_WORKSPACE_ID,
	type WorkspaceSession,
	type WorkspaceSummary,
} from "../../types/workspace";
import { workspaceQueryKeyForHost } from "../../hooks/useWorkspaceQuery";
import { AgentAvatar } from "../AgentAvatar";
import { ConfirmDialog } from "../ConfirmDialog";
import { CrewFaceStack } from "../crew/CrewFace";
import { SessionArchiveShortcut } from "../SessionTopbarActions";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Input } from "../ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import {
	CrewSessionMenuItems,
	ForkSessionMenuItems,
	ForkSessionRenameDialog,
	SessionArchiveConfirmHost,
	SHELL_MENU_WIDTH_CLASS,
	ShellDropdownMenuScope,
	useConfirmedSessionArchive,
} from "./menus";
import { SessionCrumb } from "./SessionCrumb";
import "./session-header.css";

export type SessionStatusTone = "accent" | "warn" | "hot" | "ok" | "muted";
export type SessionStatusGlyph = "spin" | "question" | "fail" | "review" | "check" | "none";

export interface SessionHeaderStatusView {
	tone: SessionStatusTone;
	glyph: SessionStatusGlyph;
	label: string;
	showAge: boolean;
}

export function deriveSessionHeaderStatus(session: WorkspaceSession, t: TFunction): SessionHeaderStatusView {
	if (session.isTerminated === true || isArchivedSession(session) || session.displayStatus === "Terminated") {
		return { tone: "muted", glyph: "none", label: t("shell.session.statusArchived"), showAge: false };
	}

	const need = classifySessionNeedsYou(session);
	if (need) {
		switch (need.reasonKey) {
			case "askedQuestion":
				return { tone: "warn", glyph: "question", label: t("shell.session.statusNeedsYou"), showAge: false };
			case "ciFailing":
				return { tone: "hot", glyph: "fail", label: t("shell.session.statusChecksFailed"), showAge: true };
			case "mergeConflicts":
				return { tone: "hot", glyph: "fail", label: t("shell.session.statusMergeConflicts"), showAge: true };
			case "needsReview":
				return { tone: "warn", glyph: "review", label: t("shell.session.statusWaitingReview"), showAge: true };
		}
	}

	if (isSessionRowWorking(session)) {
		const fixing = session.displayStatus === "Fixing CI failures";
		return {
			tone: "accent",
			glyph: "spin",
			label: fixing ? t("shell.session.statusFixing") : t("shell.session.statusWorking"),
			showAge: true,
		};
	}

	if (
		session.displayStatus === "Mergeable" ||
		session.displayStatus === "Approved" ||
		session.status === "mergeable" ||
		session.status === "approved"
	) {
		return { tone: "ok", glyph: "check", label: t("shell.session.statusReadyToMerge"), showAge: true };
	}

	if (session.displayStatus === "Merged" || session.status === "merged") {
		return { tone: "ok", glyph: "check", label: t("shell.session.statusMerged"), showAge: true };
	}

	return { tone: "muted", glyph: "none", label: t("shell.session.statusIdle"), showAge: true };
}

export function deriveCrewHeaderStatus(job: CrewJob, t: TFunction): SessionHeaderStatusView {
	if (job.archivedAt) {
		return { tone: "muted", glyph: "none", label: t("shell.session.statusArchived"), showAge: false };
	}
	if (job.phase === "awaiting_approval") {
		return { tone: "warn", glyph: "question", label: t("shell.session.statusPlanNeedsYes"), showAge: false };
	}
	const seatAsking = job.seats.some(
		(seat) => !seat.standby && (seat.waiting?.kind === "input" || (!seat.waiting && seat.state === "waiting" && job.phase === "running")),
	);
	if (seatAsking) {
		return { tone: "warn", glyph: "question", label: t("shell.session.statusNeedsYou"), showAge: false };
	}
	if (job.phase === "planning" || job.phase === "running") {
		return { tone: "accent", glyph: "spin", label: t("shell.session.statusWorking"), showAge: true };
	}
	if (job.phase === "done") {
		return { tone: "ok", glyph: "check", label: t("shell.session.statusReadyToMerge"), showAge: false };
	}
	return { tone: "muted", glyph: "none", label: t("shell.session.statusIdle"), showAge: false };
}

function StatusGlyph({ glyph }: { glyph: SessionStatusGlyph }) {
	switch (glyph) {
		case "spin":
			return <SpinningIcon icon={LoaderCircle} className="size-icon-xs animate-spin motion-reduce:animate-none" aria-hidden="true" />;
		case "question":
			return (
				<span className="bhq-sh-q" aria-hidden="true">
					?
				</span>
			);
		case "fail":
			return <CircleX className="size-icon-xs" aria-hidden="true" />;
		case "review":
			return <GitPullRequest className="size-icon-xs" aria-hidden="true" />;
		case "check":
			return <Check className="size-icon-xs" aria-hidden="true" />;
		case "none":
			return null;
	}
}

type CachedConversationPage = {
	settings?: { model?: string };
	modelReroute?: { toModel?: string };
};

function readCachedSessionModel(
	queryClient: ReturnType<typeof useQueryClient>,
	sessionId: string | undefined,
	hostId: string | undefined,
): string | undefined {
	if (!sessionId) return undefined;
	const cached = queryClient.getQueryData<InfiniteData<CachedConversationPage>>(conversationQueryKey(sessionId, hostId));
	const page = cached?.pages?.[0];
	const model = page?.modelReroute?.toModel || page?.settings?.model;
	return model && model.trim().length > 0 ? model.trim() : undefined;
}

/** Reads the session's active model from cached conversation data without triggering fetches. */
export function useSessionModelName(sessionId: string | undefined, hostId?: string): string | undefined {
	const queryClient = useQueryClient();
	const targetHash = useMemo(
		() => (sessionId ? hashKey(conversationQueryKey(sessionId, hostId)) : ""),
		[hostId, sessionId],
	);
	const subscribe = useCallback(
		(onChange: () => void) => {
			if (!targetHash) return () => {};
			return queryClient.getQueryCache().subscribe((event) => {
				if (event.query.queryHash !== targetHash) return;
				if (event.type === "updated" || event.type === "removed") {
					onChange();
				}
			});
		},
		[queryClient, targetHash],
	);
	const getSnapshot = useCallback(
		() => readCachedSessionModel(queryClient, sessionId, hostId),
		[hostId, queryClient, sessionId],
	);
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function SessionOpenEditorButton({
	sessionId,
	projectId,
	sessionCreatedAt,
	sessionTerminated,
	registerShortcut = true,
}: {
	sessionId: string;
	projectId: string;
	sessionCreatedAt?: string;
	sessionTerminated?: boolean;
	registerShortcut?: boolean;
}) {
	const { t } = useTranslation();
	const stateQuery = useEditorHandoffState(sessionId, { sessionCreatedAt, sessionTerminated });
	const open = useOpenSessionTarget();
	const showGlobalToast = useUiStore((state) => state.showGlobalToast);
	const state = stateQuery.data;
	const targets = state?.targets ?? [];
	const editors = targets.filter((target) => target.kind === "editor");
	const preferred = editors.find((target) => target.id === state?.preferredEditorId);
	const fileManager = targets.find((target) => target.kind === "file_manager");
	const mainTarget = preferred ?? fileManager;
	const workspaceAvailable = state?.workspaceAvailable === true;
	const busy = stateQuery.isPending || open.isPending;
	const mainDisabled = busy || !workspaceAvailable || !mainTarget;

	const launch = useCallback(
		(targetId?: OpenTargetId) => {
			const target = targetId ? targets.find((entry) => entry.id === targetId) : preferred;
			open.mutateAsync({ sessionId, projectId, ...(targetId ? { targetId } : {}) }).catch((error: unknown) => {
				showGlobalToast(
					t("editor.openInTarget", { name: target?.name ?? "" }),
					error instanceof Error ? error.message : undefined,
					"error",
				);
			});
		},
		[open, preferred, projectId, sessionId, showGlobalToast, t, targets],
	);

	const launchMain = useCallback(() => {
		if (preferred) launch();
		else if (mainTarget) launch(mainTarget.id);
	}, [launch, mainTarget, preferred]);

	useSessionShortcut(
		"open-in-editor",
		() => {
			if (busy || !workspaceAvailable) return;
			launchMain();
		},
		registerShortcut,
	);
	useSessionMenuAvailable("open-in-editor", registerShortcut && !mainDisabled);
	useSessionMenuAvailable("open-in-file-manager", registerShortcut && !busy && workspaceAvailable && Boolean(fileManager));
	useAppMenuAction("open-in-file-manager", () => {
		if (registerShortcut && fileManager) launch(fileManager.id);
	});

	const label = preferred
		? t("shell.session.openInTarget", { name: preferred.name })
		: t("shell.session.openInEditor");

	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					type="button"
					size="sm"
					variant="secondary"
					data-testid="session-header-open-editor"
					disabled={mainDisabled}
					onClick={launchMain}
				>
					<ExternalLink className="size-icon-xs" aria-hidden="true" />
					<span>{label}</span>
				</Button>
			</TooltipTrigger>
			<TooltipContent side="bottom" shortcut={registerShortcut ? "open-in-editor" : undefined}>
				{label}
			</TooltipContent>
		</Tooltip>
	);
}

function SessionDetailsToggleButton({
	uiSessionId,
	isOpenOverride,
	onToggle,
}: {
	uiSessionId?: string;
	isOpenOverride?: boolean;
	onToggle: () => void;
}) {
	const { t } = useTranslation();
	const storeOpen = useUiStore((state) => (uiSessionId ? inspectorIsOpen(state.inspectorSessions, uiSessionId) : false));
	const isOpen = isOpenOverride ?? storeOpen;
	const tooltipLabel = isOpen ? t("shell.session.hideDetails") : t("shell.session.showDetails");

	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					type="button"
					size="sm"
					variant="secondary"
					className="bhq-details-btn"
					data-testid="session-header-details-toggle"
					data-telemetry-id="topbar.inspector"
					data-active={isOpen ? "true" : "false"}
					aria-pressed={isOpen}
					onClick={onToggle}
				>
					<PanelRight className="size-icon-sm" aria-hidden="true" />
					<span>{t("shell.session.details")}</span>
				</Button>
			</TooltipTrigger>
			<TooltipContent side="bottom" shortcut="toggle-inspector">
				{tooltipLabel}
			</TooltipContent>
		</Tooltip>
	);
}

export interface SessionHeaderInterfaceSwitch {
	renderedMode?: "chat" | "tui";
	switchPending?: boolean;
	switchControl?: ReactNode;
	switchAction?: {
		disabled: boolean;
		reason?: string;
		run: () => void;
	};
}

export interface SessionHeaderProps {
	session: WorkspaceSession | undefined;
	workspace?: WorkspaceSummary;
	hostId?: string;
	uiSessionId: string;
	interfaceSwitch?: SessionHeaderInterfaceSwitch;
	hasInspector?: boolean;
	onToggleInspector?: () => void;
}

export function SessionHeader({
	session,
	workspace,
	hostId,
	uiSessionId,
	interfaceSwitch,
	hasInspector = false,
	onToggleInspector,
}: SessionHeaderProps) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const [renameOpen, setRenameOpen] = useState(false);
	const archive = useConfirmedSessionArchive();
	const nowMs = useClockNowMs(Boolean(session), 60_000);
	const model = useSessionModelName(session?.id, hostId);

	usePageEscape({ enabled: Boolean(session) });

	const status = useMemo(
		() => (session ? deriveSessionHeaderStatus(session, t) : null),
		[session, t],
	);

	if (!session) return null;

	const isOrchestrator = isOrchestratorSession(session);
	const title = session.title || (isOrchestrator ? t("shell.session.lead") : session.id);
	const pr = primaryPR(session);
	const branch = session.branch && !session.branchNaming ? session.branch : undefined;
	const age = status?.showAge ? formatTimeTerse(sessionTimestamp(session), nowMs) : "";
	const activeMode: "chat" | "tui" = interfaceSwitch?.renderedMode ?? (session.mode === "chat" ? "chat" : "tui");
	const canSwitch = Boolean(interfaceSwitch?.switchAction && !interfaceSwitch.switchAction.disabled && !interfaceSwitch.switchPending);
	const switchDisabledReason = interfaceSwitch?.switchAction?.reason ?? t("shell.session.switchUnavailable");
	const showLocalEditor = !hostId && !session.cloud && workspace?.kind !== CLOUD_PROJECT_KIND;
	const archiveTarget = !isOrchestrator && canArchiveWorkerSession(session) ? session : undefined;

	const handleModeClick = (targetMode: "chat" | "tui") => {
		if (targetMode === activeMode || !canSwitch) return;
		interfaceSwitch?.switchAction?.run();
	};

	const renderModeButton = (mode: "chat" | "tui", label: string, icon: ReactNode, testId: string) => {
		const active = activeMode === mode;
		const disabled = !active && !canSwitch;
		const button = (
			<button
				type="button"
				className="bhq-segg-btn"
				data-testid={testId}
				data-active={active ? "true" : "false"}
				aria-pressed={active}
				disabled={disabled}
				onClick={() => handleModeClick(mode)}
			>
				{icon}
				<span>{label}</span>
			</button>
		);
		if (!disabled) return button;
		return (
			<Tooltip>
				<TooltipTrigger asChild>
					<span className="inline-flex">{button}</span>
				</TooltipTrigger>
				<TooltipContent side="bottom">{switchDisabledReason}</TooltipContent>
			</Tooltip>
		);
	};

	return (
		<>
			<header
				className="bhq-sh"
				data-testid="shell-session-header"
				data-session-id={session.id}
				data-session-mode={activeMode}
			>
				<div className="bhq-sh-main">
					<SessionCrumb session={session} workspace={workspace} sessionTitle={title} hostId={hostId} />
					<h1 className="bhq-sh-title" data-testid="session-header-title">
						{title}
					</h1>
					<div className="bhq-sh-meta" data-testid="session-header-meta">
						<span className="bhq-sh-agent" data-testid="session-header-agent">
							<AgentAvatar provider={session.provider} className="size-icon-sm" decorative />
							<span>{agentLabel(session.provider)}</span>
						</span>
						{model ? (
							<>
								<span className="bhq-sh-dot" aria-hidden="true" />
								<span data-testid="session-header-model">{model}</span>
							</>
						) : null}
						{branch ? (
							<>
								<span className="bhq-sh-dot" aria-hidden="true" />
								<span className="bhq-chip" data-testid="session-header-branch" title={branch}>
									<GitBranch className="size-icon-xs shrink-0" aria-hidden="true" />
									<span className="truncate">{branch}</span>
								</span>
							</>
						) : null}
						{pr ? (
							<button
								type="button"
								className="bhq-chip bhq-chip-btn"
								data-testid="session-header-pr"
								aria-label={t("shell.session.openPullRequest", { number: pr.number })}
								onClick={() => openPR(uiSessionId, pr.url)}
							>
								<GitPullRequest className="size-icon-xs shrink-0" aria-hidden="true" />
								<span>#{pr.number}</span>
							</button>
						) : null}
						{status ? (
							<span className="bhq-sh-status" data-tone={status.tone} data-testid="session-header-status">
								<StatusGlyph glyph={status.glyph} />
								<span>{age ? `${status.label} · ${age}` : status.label}</span>
							</span>
						) : null}
					</div>
				</div>

				<div className="bhq-sh-actions">
					{interfaceSwitch?.switchPending && interfaceSwitch.switchControl ? (
						<div className="inline-flex shrink-0 items-center" data-testid="session-mode-pending">
							{interfaceSwitch.switchControl}
						</div>
					) : (
						<div
							role="group"
							aria-label={t("shell.session.modeToggleAria")}
							className="bhq-segg"
							data-testid="session-mode-toggle"
						>
							{renderModeButton(
								"chat",
								t("shell.session.modeChat"),
								<MessageSquare className="size-icon-xs" aria-hidden="true" />,
								"session-mode-chat",
							)}
							{renderModeButton(
								"tui",
								t("shell.session.modeTerminal"),
								<Terminal className="size-icon-xs" aria-hidden="true" />,
								"session-mode-terminal",
							)}
						</div>
					)}

					{showLocalEditor ? (
						<SessionOpenEditorButton
							key={`open-workspace-${session.id}`}
							sessionId={session.id}
							projectId={session.workspaceId}
							sessionCreatedAt={session.createdAt}
							sessionTerminated={session.isTerminated}
						/>
					) : null}

					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<Button
								type="button"
								size="icon-sm"
								variant="secondary"
								data-testid="session-header-menu-trigger"
								aria-label={t("shell.menu.session.moreActions")}
							>
								<Ellipsis className="size-icon-sm" aria-hidden="true" />
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" side="bottom" className={SHELL_MENU_WIDTH_CLASS}>
							<ShellDropdownMenuScope>
								<ForkSessionMenuItems
									session={session}
									isCurrentSession
									onRename={() => setRenameOpen(true)}
									onArchive={() => archive.requestArchive(session)}
								/>
							</ShellDropdownMenuScope>
						</DropdownMenuContent>
					</DropdownMenu>

					{hasInspector && onToggleInspector ? (
						<SessionDetailsToggleButton uiSessionId={uiSessionId} onToggle={onToggleInspector} />
					) : null}
				</div>
			</header>

			<ForkSessionRenameDialog open={renameOpen} onOpenChange={setRenameOpen} session={session} />
			<SessionArchiveConfirmHost
				session={archive.pendingSession}
				onCancel={archive.cancelArchive}
				onConfirm={archive.confirmArchive}
			/>
			{archiveTarget ? (
				<SessionArchiveShortcut
					key={archiveTarget.id}
					session={archiveTarget}
					onKilled={(workspaceId) => {
						const workspaces = queryClient.getQueryData<WorkspaceSummary[]>(workspaceQueryKeyForHost(hostId)) ?? [];
						const fullWorkspace = workspaces.find((candidate) => candidate.id === workspaceId);
						const nextRoute = resolveNextNavigationAfterSessionKill(fullWorkspace, archiveTarget.id);
						if (nextRoute.target === "session") {
							void navigate(sessionNavigateTarget(workspaceId, nextRoute.sessionId, hostId));
							return;
						}
						if (workspaceId === STANDALONE_WORKSPACE_ID || (workspaceId === workspace?.id && isScratchpadWorkspace(workspace))) {
							void navigate({ to: "/" });
							return;
						}
						void navigate(projectNavigateTarget(workspaceId, hostId));
					}}
				/>
			) : null}
		</>
	);
}

export interface CrewSessionHeaderProps {
	job: CrewJob;
	projectName: string;
	members: readonly CrewMember[];
	ownerSession?: WorkspaceSession;
	inspectorOpen: boolean;
	onToggleInspector: () => void;
}

export function CrewSessionHeader({
	job,
	projectName,
	members,
	ownerSession,
	inspectorOpen,
	onToggleInspector,
}: CrewSessionHeaderProps) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const renameJob = useRenameCrewJob();
	const archiveJob = useArchiveCrewJob();
	const [renameOpen, setRenameOpen] = useState(false);
	const [draftTitle, setDraftTitle] = useState(job.title);
	const inputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (!renameOpen) return;
		setDraftTitle(job.title);
		const frame = requestAnimationFrame(() => inputRef.current?.select());
		return () => cancelAnimationFrame(frame);
	}, [job.title, renameOpen]);

	const status = useMemo(() => deriveCrewHeaderStatus(job, t), [job, t]);
	const isFinished = job.phase === "done" || job.phase === "cancelled";
	const activeCount = job.seats.length;
	const branch = ownerSession?.branch && !ownerSession.branchNaming ? ownerSession.branch : undefined;

	const openCrewTab = () => {
		writeLastProjectTab(job.projectId, "crew");
		void navigate({ to: "/projects/$projectId/crew/manage", params: { projectId: job.projectId } });
	};

	const commitRename = () => {
		const trimmed = draftTitle.trim();
		setRenameOpen(false);
		if (!trimmed || trimmed === job.title) return;
		renameJob.mutate({ jobId: job.id, title: trimmed });
	};

	return (
		<>
			<header
				className="bhq-sh"
				data-testid="shell-session-header"
				data-session-kind="crew"
				data-crew-job={job.id}
			>
				<div className="bhq-sh-main">
					<SessionCrumb projectId={job.projectId} projectName={projectName} sessionTitle={job.title} />
					<h1 className="bhq-sh-title" data-testid="session-header-title">
						{job.title}
					</h1>
					<div className="bhq-sh-meta" data-testid="session-header-meta">
						<span className="bhq-sh-agent" data-testid="session-header-agent">
							<CrewFaceStack members={members} max={4} />
							<span>{t("shell.session.crewCount", { count: activeCount })}</span>
						</span>
						{branch ? (
							<>
								<span className="bhq-sh-dot" aria-hidden="true" />
								<span className="bhq-chip" data-testid="session-header-branch" title={branch}>
									<GitBranch className="size-icon-xs shrink-0" aria-hidden="true" />
									<span className="truncate">{branch}</span>
								</span>
							</>
						) : null}
						<span className="bhq-sh-status" data-tone={status.tone} data-testid="session-header-status">
							<StatusGlyph glyph={status.glyph} />
							<span>{status.label}</span>
						</span>
					</div>
				</div>

				<div className="bhq-sh-actions">
					{ownerSession ? (
						<SessionOpenEditorButton
							key={`open-workspace-${ownerSession.id}`}
							sessionId={ownerSession.id}
							projectId={ownerSession.workspaceId}
							sessionCreatedAt={ownerSession.createdAt}
							sessionTerminated={ownerSession.isTerminated}
						/>
					) : null}

					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<Button
								type="button"
								size="icon-sm"
								variant="secondary"
								data-testid="session-header-menu-trigger"
								aria-label={t("crew.sidebar.jobActions", { title: job.title })}
							>
								<Ellipsis className="size-icon-sm" aria-hidden="true" />
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" side="bottom" className={SHELL_MENU_WIDTH_CLASS}>
							<ShellDropdownMenuScope>
								<CrewSessionMenuItems
									isCurrentCrewSession
									isFinished={isFinished}
									onOpenCrewTab={openCrewTab}
									onRename={() => setRenameOpen(true)}
									onArchive={isFinished ? () => archiveJob.mutate({ jobId: job.id, archived: true }) : undefined}
								/>
							</ShellDropdownMenuScope>
						</DropdownMenuContent>
					</DropdownMenu>

					<SessionDetailsToggleButton isOpenOverride={inspectorOpen} onToggle={onToggleInspector} />
				</div>
			</header>

			<ConfirmDialog
				open={renameOpen}
				onOpenChange={setRenameOpen}
				title={t("crew.sidebar.renameJob", { title: job.title })}
				description={null}
				confirmLabel={t("shell.menu.crew.rename")}
				confirmDisabled={!draftTitle.trim()}
				onConfirm={commitRename}
			>
				<Input
					ref={inputRef}
					aria-label={t("crew.sidebar.renameJob", { title: job.title })}
					value={draftTitle}
					onChange={(event) => setDraftTitle(event.target.value)}
					onKeyDown={(event) => {
						if (event.key !== "Enter" || event.nativeEvent.isComposing || !draftTitle.trim()) return;
						event.preventDefault();
						commitRename();
					}}
				/>
			</ConfirmDialog>
		</>
	);
}
