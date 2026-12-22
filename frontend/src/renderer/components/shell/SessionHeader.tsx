// Fork addition (Shell). Unified header for standard sessions and crew sessions:
// breadcrumb, title, meta row (agent, model, branch, PR, status + age), live
// Chat | Terminal switch, Open in editor, unified session menu, Details toggle.

import { hashKey, type InfiniteData, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
	Archive,
	Check,
	CircleX,
	Ellipsis,
	ExternalLink,
	GitBranch,
	GitPullRequest,
	LoaderCircle,
	MessageSquare,
	PanelRight,
	Pause,
	Play,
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
import { crewEnabled } from "../../lib/crew/crew-flag";
import { crewRunState } from "../../lib/crew/crew-jobs";
import { resolveSessionObservedModel, summarizeCrewJobModels, type ObservedModelSnapshot } from "../../lib/crew/crew-model-label";
import { crewAvailable } from "../../lib/crew/crew-scope";
import { formatEffortLabel } from "../settings/EffortPicker";
import { queryShown } from "../../lib/dom-selectors";
import { formatTimeTerse, useClockNowMs } from "../../lib/format-time";
import { projectNavigateTarget, sessionNavigateTarget } from "../../lib/navigate-to-session";
import { openPR } from "../../lib/pr-tabs";
import { isSessionRowWorking } from "../../lib/session-presentation";
import { useForkSessionMenuAvailable } from "../../lib/shell/fork-menu-commands";
import { classifySessionNeedsYou, isCrewSeatWaitingForInput, sessionTimestamp } from "../../lib/shell/needs-you";
import { usePageEscape } from "../../lib/shell/page-escape";
import { projectTabRoute, writeLastProjectTab, type ProjectTabId } from "../../lib/shell/project-tabs";
import { isArchivedSession } from "../../lib/standalone-archive";
import { inspectorIsOpen, useUiStore } from "../../stores/ui-store";
import type { CrewJob, CrewMember } from "../../types/crew";
import {
	canArchiveWorkerSession,
	CLOUD_PROJECT_KIND,
	isOrchestratorSession,
	newestActiveOrchestrator,
	primaryPR,
	STANDALONE_PROJECT_KIND,
	STANDALONE_WORKSPACE_ID,
	type WorkspaceSession,
	type WorkspaceSummary,
} from "../../types/workspace";
import { AgentAvatar } from "../AgentAvatar";
import { ConfirmDialog } from "../ConfirmDialog";
import { CrewFaceStack } from "../crew/CrewFace";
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
import { SessionArchivedBanner } from "./SessionArchivedBanner";
import { SessionCrumb } from "./SessionCrumb";
import "./session-family.css";
import "./session-header.css";

export type SessionStatusTone = "accent" | "warn" | "hot" | "ok" | "muted";
export type SessionStatusGlyph = "spin" | "question" | "fail" | "review" | "check" | "archive" | "none";

export interface SessionHeaderStatusView {
	tone: SessionStatusTone;
	glyph: SessionStatusGlyph;
	label: string;
	showAge: boolean;
}

export function deriveSessionHeaderStatus(session: WorkspaceSession, t: TFunction): SessionHeaderStatusView {
	if (session.isTerminated === true || isArchivedSession(session) || session.displayStatus === "Terminated") {
		return { tone: "muted", glyph: "archive", label: t("shell.session.statusArchived"), showAge: false };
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

function anySeatWorking(job: CrewJob): boolean {
	return job.seats.some((seat) => !seat.standby && seat.state === "working");
}

export function deriveCrewHeaderStatus(job: CrewJob, t: TFunction, working = anySeatWorking(job)): SessionHeaderStatusView {
	if (job.archivedAt) {
		return { tone: "muted", glyph: "none", label: t("shell.session.statusArchived"), showAge: false };
	}
	if (job.phase === "awaiting_approval") {
		return { tone: "warn", glyph: "question", label: t("shell.session.statusPlanNeedsYes"), showAge: false };
	}
	if (job.seats.some((seat) => isCrewSeatWaitingForInput(job, seat))) {
		return { tone: "warn", glyph: "question", label: t("shell.session.statusNeedsYou"), showAge: false };
	}
	if (job.pausedAt) {
		if (crewRunState(job, working) === "stillRunning") {
			return { tone: "accent", glyph: "spin", label: `${t("crew.state.paused")} · ${t("crew.state.stillRunning")}`, showAge: false };
		}
		return { tone: "muted", glyph: "none", label: t("crew.state.paused"), showAge: false };
	}
	if (job.phase === "planning" || job.phase === "running") {
		const anyWorking = working;
		const anyFailed = job.seats.some((seat) => !seat.standby && seat.state === "failed");
		const showProgress = job.phase === "running" && job.tasks.length > 0;
		const done = job.tasks.filter((task) => task.state === "done").length;
		const total = job.tasks.length;
		if (!anyWorking && anyFailed) {
			return {
				tone: "hot",
				glyph: "fail",
				label: t("crew.session.stopped", "Stopped"),
				showAge: false,
			};
		}
		if (!anyWorking) {
			if (showProgress) {
				return {
					tone: "muted",
					glyph: "none",
					label: t("crew.session.idleProgress", { done, total, defaultValue: "Idle · {{done}} of {{total}} tasks" }),
					showAge: false,
				};
			}
			return { tone: "muted", glyph: "none", label: t("shell.session.statusIdle"), showAge: true };
		}
		if (showProgress) {
			return {
				tone: "accent",
				glyph: "spin",
				label: t("crew.session.workingProgress", { done, total }),
				showAge: false,
			};
		}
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
		case "archive":
			return <Archive className="size-icon-xs" aria-hidden="true" />;
		case "none":
			return null;
	}
}

function readCachedSessionModel(
	queryClient: ReturnType<typeof useQueryClient>,
	sessionId: string | undefined,
	hostId: string | undefined,
	t: TFunction,
): string | undefined {
	if (!sessionId) return undefined;
	const cached = queryClient.getQueryData<InfiniteData<ObservedModelSnapshot>>(conversationQueryKey(sessionId, hostId));
	const page = cached?.pages?.[0];
	const { model, effort } = resolveSessionObservedModel(page);
	if (!model) return undefined;
	return effort ? `${model} · ${formatEffortLabel(effort, t)}` : model;
}

/** Reads the session's active model from cached conversation data without triggering fetches. */
export function useSessionModelName(sessionId: string | undefined, hostId?: string): string | undefined {
	const { t } = useTranslation();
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
		() => readCachedSessionModel(queryClient, sessionId, hostId, t),
		[hostId, queryClient, sessionId, t],
	);
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function SessionBranchChip({ branch }: { branch: string }) {
	return (
		<>
			<span className="bhq-sh-dot" aria-hidden="true" />
			<span className="bhq-chip" data-testid="session-header-branch" title={branch}>
				<GitBranch className="size-icon-xs shrink-0" aria-hidden="true" />
				<span className="truncate">{branch}</span>
			</span>
		</>
	);
}

function SessionStatusBadge({ status, age }: { status: SessionHeaderStatusView; age?: string }) {
	return (
		<span className="bhq-sh-status" data-tone={status.tone} data-testid="session-header-status">
			<StatusGlyph glyph={status.glyph} />
			<span>{age ? `${status.label} · ${age}` : status.label}</span>
		</span>
	);
}

function SessionOpenEditorButton({
	sessionId,
	projectId,
	sessionCreatedAt,
	sessionTerminated,
}: {
	sessionId: string;
	projectId: string;
	sessionCreatedAt?: string;
	sessionTerminated?: boolean;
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

	useSessionShortcut("open-in-editor", () => {
		if (busy || !workspaceAvailable) return;
		launchMain();
	});
	useSessionMenuAvailable("open-in-editor", !mainDisabled);
	useSessionMenuAvailable("open-in-file-manager", !busy && workspaceAvailable && Boolean(fileManager));
	useAppMenuAction("open-in-file-manager", () => {
		if (fileManager) launch(fileManager.id);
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
			<TooltipContent side="bottom" shortcut="open-in-editor">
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

function useSessionProjectTabMenu(
	projectId: string | undefined,
	canCrewTabs: boolean,
	hostId?: string,
) {
	const navigate = useNavigate();
	const hasProject = Boolean(projectId);
	const goTab = useCallback(
		(tab: ProjectTabId) => {
			if (!projectId) return;
			writeLastProjectTab(projectId, tab);
			if (hostId && tab === "board") {
				void navigate(projectNavigateTarget(projectId, hostId));
				return;
			}
			void navigate(projectTabRoute(tab, projectId));
		},
		[hostId, navigate, projectId],
	);
	useSessionShortcut("project-tab-board", () => goTab("board"), hasProject);
	useSessionShortcut("project-tab-map", () => goTab("map"), hasProject && canCrewTabs);
	useSessionShortcut("project-tab-studio", () => goTab("studio"), hasProject && canCrewTabs);
	useForkSessionMenuAvailable("project-tab-board", hasProject);
	useForkSessionMenuAvailable("project-tab-map", hasProject && canCrewTabs);
	useForkSessionMenuAvailable("project-tab-studio", hasProject && canCrewTabs);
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
	const [renameOpen, setRenameOpen] = useState(false);
	const archive = useConfirmedSessionArchive();
	const model = useSessionModelName(session?.id, hostId);

	const dismissRunningTurn = useCallback((): boolean => {
		const stopBtn = queryShown<HTMLButtonElement>('[data-chat-find-scope] [data-telemetry-id="composer.stop"]:not(:disabled)');
		if (!stopBtn) return false;
		stopBtn.click();
		return true;
	}, []);

	usePageEscape({ enabled: Boolean(session), onDismissLayer: dismissRunningTurn });

	const status = useMemo(
		() => (session ? deriveSessionHeaderStatus(session, t) : null),
		[session, t],
	);
	const nowMs = useClockNowMs(Boolean(session && status?.showAge), 60_000);
	const isOrchestrator = session ? isOrchestratorSession(session) : false;
	const archiveTarget = session && !isOrchestrator && canArchiveWorkerSession(session) ? session : undefined;
	const isProjectSession = Boolean(
		session &&
		session.workspaceId &&
		session.workspaceId !== STANDALONE_WORKSPACE_ID &&
		workspace?.kind !== STANDALONE_PROJECT_KIND &&
		!workspace?.standaloneAgent,
	);
	const canCrewTabs = isProjectSession && !hostId && crewEnabled() && crewAvailable(workspace);
	const activeLead = useMemo(
		() => (workspace ? newestActiveOrchestrator(workspace.sessions) : undefined),
		[workspace],
	);
	const canOpenLead = isProjectSession && !isOrchestrator && !workspace?.shared && Boolean(activeLead);

	useSessionProjectTabMenu(isProjectSession ? session?.workspaceId : undefined, canCrewTabs, hostId);

	useSessionShortcut(
		"open-orchestrator",
		() => {
			if (!session || !activeLead) return;
			void navigate(sessionNavigateTarget(session.workspaceId, activeLead.id, hostId));
		},
		canOpenLead,
	);
	useForkSessionMenuAvailable("open-orchestrator", canOpenLead);

	useSessionShortcut(
		"archive-session",
		() => {
			if (archiveTarget) archive.requestArchive(archiveTarget);
		},
		Boolean(archiveTarget),
	);
	useSessionMenuAvailable("archive-session", Boolean(archiveTarget));

	if (!session) return null;

	const title = session.title || (isOrchestrator ? t("shell.session.lead") : session.id);
	const pr = primaryPR(session);
	const branch = session.branch && !session.branchNaming ? session.branch : undefined;
	const age = status?.showAge ? formatTimeTerse(sessionTimestamp(session), nowMs) : "";
	const activeMode: "chat" | "tui" = interfaceSwitch?.renderedMode ?? (session.mode === "chat" ? "chat" : "tui");
	const canSwitch = Boolean(interfaceSwitch?.switchAction && !interfaceSwitch.switchAction.disabled && !interfaceSwitch.switchPending);
	const switchDisabledReason = interfaceSwitch?.switchAction?.reason ?? t("shell.session.switchUnavailable");
	const showLocalEditor = !hostId && !session.cloud && workspace?.kind !== CLOUD_PROJECT_KIND;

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
						{branch ? <SessionBranchChip branch={branch} /> : null}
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
						{status ? <SessionStatusBadge status={status} age={age} /> : null}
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

			<SessionArchivedBanner session={session} workspace={workspace} hostId={hostId} />

			<ForkSessionRenameDialog open={renameOpen} onOpenChange={setRenameOpen} session={session} />
			<SessionArchiveConfirmHost
				session={archive.pendingSession}
				onCancel={archive.cancelArchive}
				onConfirm={archive.confirmArchive}
			/>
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
	onPause?: () => void;
	onResume?: () => void;
	pausePending?: boolean;
	resumePending?: boolean;
	seatsWorking?: boolean;
}

export function CrewSessionHeader({
	job,
	projectName,
	members,
	ownerSession,
	inspectorOpen,
	onToggleInspector,
	onPause,
	onResume,
	pausePending = false,
	resumePending = false,
	seatsWorking,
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

	const status = useMemo(() => deriveCrewHeaderStatus(job, t, seatsWorking), [job, seatsWorking, t]);
	const modelSummary = useMemo(() => summarizeCrewJobModels(job, members, t), [job, members, t]);
	const isFinished = job.phase === "done" || job.phase === "cancelled";
	const showResume = Boolean(job.pausedAt) || (job.phase === "running" && !(seatsWorking ?? anySeatWorking(job)));
	const activeCount = job.seats.length;
	const branch = (ownerSession?.branch && !ownerSession.branchNaming ? ownerSession.branch : undefined) || (job.branch || undefined);

	useSessionProjectTabMenu(job.projectId, crewEnabled());
	useSessionMenuAvailable("toggle-inspector", true);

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
						<span className="bhq-sh-dot" aria-hidden="true" />
						<span className="bhq-sh-agent min-w-0" data-testid="crew-header-model" title={modelSummary.title}>
							{modelSummary.harness ? <AgentAvatar provider={modelSummary.harness as WorkspaceSession["provider"]} className="size-icon-xs shrink-0" decorative /> : null}
							<span className="truncate">{modelSummary.label}</span>
						</span>
						{branch ? <SessionBranchChip branch={branch} /> : null}
						<SessionStatusBadge status={status} />
					</div>
				</div>

				<div className="bhq-sh-actions">
					{showResume && onResume ? (
						<Button
							type="button"
							size="sm"
							variant="primary"
							data-testid="crew-header-resume"
							disabled={resumePending}
							onClick={onResume}
						>
							<Play className="size-icon-xs" aria-hidden="true" />
							<span>{t("crew.room.resume", "Resume")}</span>
						</Button>
					) : null}
					{!showResume && onPause ? (
						<Button
							type="button"
							size="sm"
							variant="secondary"
							data-testid="crew-header-pause"
							disabled={pausePending}
							onClick={onPause}
						>
							<Pause className="size-icon-xs" aria-hidden="true" />
							<span>{t("crew.room.pause", "Pause")}</span>
						</Button>
					) : null}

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
				initialFocusRef={inputRef}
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
