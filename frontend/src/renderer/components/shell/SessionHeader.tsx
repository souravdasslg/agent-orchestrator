// Fork addition (Shell). The shared header for standard and crew sessions:
// project, title and status on the left; who is working, the Chat | Terminal
// switch or Resume/Pause, the session menu and the Details toggle on the right.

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
import { crewRunState, crewSeatActivity, isOpenJob } from "../../lib/crew/crew-jobs";
import { describeModel, resolveSessionObservedModel, type ObservedModelSnapshot } from "../../lib/crew/crew-model-label";
import { crewAvailable } from "../../lib/crew/crew-scope";
import { formatTimeTerse, useClockNowMs } from "../../lib/format-time";
import { projectNavigateTarget, sessionNavigateTarget } from "../../lib/navigate-to-session";
import { openPR } from "../../lib/pr-tabs";
import { isSessionRowWorking } from "../../lib/session-presentation";
import { useForkSessionMenuAvailable } from "../../lib/shell/fork-menu-commands";
import { classifySessionNeedsYou, isCrewSeatWaitingForInput, sessionTimestamp } from "../../lib/shell/needs-you";
import { dismissRunningTurn, usePageEscape } from "../../lib/shell/page-escape";
import { projectTabRoute, writeLastProjectTab, type ProjectTabId } from "../../lib/shell/project-tabs";
import { isArchivedSession } from "../../lib/standalone-archive";
import { inspectorIsOpen, useUiStore } from "../../stores/ui-store";
import type { CrewJob } from "../../types/crew";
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
import { useCrewSessionInfo } from "../crew/CrewSessionTab";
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
import { useSessionParent } from "./SessionCrumb";
import { ShellHeader } from "./ShellHeader";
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
	return crewSeatActivity(job).some(({ seat, working }) => !seat.standby && working);
}

export function deriveCrewHeaderStatus(job: CrewJob, t: TFunction, anyWorking = anySeatWorking(job)): SessionHeaderStatusView {
	if (job.archivedAt) {
		return { tone: "muted", glyph: "none", label: t("shell.session.statusArchived"), showAge: false };
	}
	if (job.phase === "awaiting_approval") {
		return { tone: "warn", glyph: "question", label: t("shell.session.statusPlanNeedsYes"), showAge: false };
	}
	const open = isOpenJob(job);
	if (open && job.seats.some((seat) => isCrewSeatWaitingForInput(job, seat))) {
		return { tone: "warn", glyph: "question", label: t("shell.session.statusNeedsYou"), showAge: false };
	}
	if (open && job.pausedAt) {
		if (crewRunState(job, anyWorking) === "stillRunning") {
			return { tone: "accent", glyph: "spin", label: `${t("crew.state.paused")} · ${t("crew.state.stillRunning")}`, showAge: false };
		}
		return { tone: "muted", glyph: "none", label: t("crew.state.paused"), showAge: false };
	}
	if (job.phase === "planning" || job.phase === "running") {
		const anyFailed = job.seats.some((seat) => !seat.standby && seat.state === "failed");
		const showProgress = job.phase === "running" && job.tasks.length > 0;
		const done = job.tasks.filter((task) => task.state === "done").length;
		const total = job.tasks.length;
		if (!anyWorking && anyFailed) {
			return {
				tone: "hot",
				glyph: "fail",
				label: t("crew.session.stopped"),
				showAge: false,
			};
		}
		if (!anyWorking) {
			if (showProgress) {
				return {
					tone: "muted",
					glyph: "none",
					label: t("crew.session.idleProgress", { done, total }),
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
	crewHarness: string | undefined,
): string | undefined {
	if (!sessionId) return undefined;
	const cached = queryClient.getQueryData<InfiniteData<ObservedModelSnapshot>>(conversationQueryKey(sessionId, hostId));
	const page = cached?.pages?.[0];
	if (!crewHarness) return page?.modelReroute?.toModel?.trim() || page?.settings?.model?.trim() || undefined;
	const { model, effort } = resolveSessionObservedModel(page);
	return model ? describeModel(crewHarness, model, effort, t) : undefined;
}

/** Reads the session's active model from cached conversation data without triggering fetches; a crew member's as its agent reports it. */
export function useSessionModelName(sessionId: string | undefined, hostId?: string, crewHarness?: string): string | undefined {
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
		() => readCachedSessionModel(queryClient, sessionId, hostId, t, crewHarness),
		[crewHarness, hostId, queryClient, sessionId, t],
	);
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function SessionStatusBadge({ status, age }: { status: SessionHeaderStatusView; age?: string }) {
	return (
		<span className="bhq-sh-status" data-tone={status.tone} data-testid="session-header-status">
			<StatusGlyph glyph={status.glyph} />
			<span className="bhq-hdr-label">{age ? `${status.label} · ${age}` : status.label}</span>
		</span>
	);
}

/** Keeps the open-in-editor shortcut and app menu commands working; the session menu that lists the editors is unmounted while closed. */
function SessionOpenEditorCommands({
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

	return null;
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
					size="icon-sm"
					variant="secondary"
					data-slot="button"
					data-testid="session-header-details-toggle"
					data-telemetry-id="topbar.inspector"
					data-active={isOpen ? "true" : "false"}
					aria-label={t("shell.session.details")}
					aria-pressed={isOpen}
					onClick={onToggle}
				>
					<PanelRight className="size-icon-sm" aria-hidden="true" />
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
	const inCrew = Boolean(useCrewSessionInfo(hostId ? undefined : session?.id));
	const model = useSessionModelName(session?.id, hostId, inCrew ? session?.provider : undefined);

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

	const parent = useSessionParent({
		projectId: session?.workspaceId,
		projectName: workspace?.name ?? session?.workspaceName,
		workspace,
		hostId: hostId ?? session?.hostId ?? workspace?.hostId,
	});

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
	const age = status?.showAge ? formatTimeTerse(sessionTimestamp(session), nowMs) : "";
	const agentText = [agentLabel(session.provider), model].filter(Boolean).join(" · ");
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
				<span className="bhq-hdr-label">{label}</span>
			</button>
		);
		return (
			<Tooltip>
				<TooltipTrigger asChild>
					<span className="inline-flex">{button}</span>
				</TooltipTrigger>
				<TooltipContent side="bottom">{disabled ? switchDisabledReason : label}</TooltipContent>
			</Tooltip>
		);
	};

	return (
		<>
			{showLocalEditor ? (
				<SessionOpenEditorCommands
					key={`open-workspace-${session.id}`}
					sessionId={session.id}
					projectId={session.workspaceId}
					sessionCreatedAt={session.createdAt}
					sessionTerminated={session.isTerminated}
				/>
			) : null}
			<ShellHeader
				data-testid="shell-session-header"
				data-session-id={session.id}
				data-session-mode={activeMode}
				title={title}
				titleTestId="session-header-title"
				parent={{ label: parent.label, onSelect: parent.onSelect, testId: "session-crumb-parent" }}
				meta={
					<>
						{status ? <SessionStatusBadge status={status} age={age} /> : null}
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
					</>
				}
				actions={
					<>
						<Tooltip>
							<TooltipTrigger asChild>
								<span className="bhq-sh-agent" role="img" aria-label={agentText} data-testid="session-header-agent">
									<AgentAvatar provider={session.provider} className="size-icon-md" decorative />
								</span>
							</TooltipTrigger>
							<TooltipContent side="bottom">{agentText}</TooltipContent>
						</Tooltip>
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
					</>
				}
			/>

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
	/** The crew's faces, to see who is doing what and switch between them. */
	faces?: ReactNode;
	/** Set while one member's messages are open on their own; the title then leads back to the crew. */
	onBackToCrew?: () => void;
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
	faces,
	onBackToCrew,
	ownerSession,
	inspectorOpen,
	onToggleInspector,
	onPause,
	onResume,
	pausePending = false,
	resumePending = false,
	seatsWorking = anySeatWorking(job),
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
	const parent = useSessionParent({ projectId: job.projectId, projectName });
	const isFinished = job.phase === "done" || job.phase === "cancelled";
	const showResume = Boolean(job.pausedAt) || (job.phase === "running" && !seatsWorking);
	const showPause = seatsWorking || !showResume;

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
			{ownerSession ? (
				<SessionOpenEditorCommands
					key={`open-workspace-${ownerSession.id}`}
					sessionId={ownerSession.id}
					projectId={ownerSession.workspaceId}
					sessionCreatedAt={ownerSession.createdAt}
					sessionTerminated={ownerSession.isTerminated}
				/>
			) : null}
			<ShellHeader
				data-testid="shell-session-header"
				data-session-kind="crew"
				data-crew-job={job.id}
				title={job.title}
				titleTestId="session-header-title"
				onTitleClick={onBackToCrew}
				titleClickLabel={t("crew.session.backToCrewSession")}
				parent={{ label: parent.label, onSelect: parent.onSelect, testId: "session-crumb-parent" }}
				meta={<SessionStatusBadge status={status} />}
				actions={
					<>
						{faces}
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
								<span className="bhq-hdr-label">{t("crew.room.resume")}</span>
							</Button>
						) : null}
						{showPause && onPause ? (
							<Button
								type="button"
								size="sm"
								variant="secondary"
								data-testid="crew-header-pause"
								disabled={pausePending}
								onClick={onPause}
							>
								<Pause className="size-icon-xs" aria-hidden="true" />
								<span className="bhq-hdr-label">{t("crew.room.pause")}</span>
							</Button>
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
										ownerSession={ownerSession}
										onOpenCrewTab={openCrewTab}
										onRename={() => setRenameOpen(true)}
										onArchive={isFinished ? () => archiveJob.mutate({ jobId: job.id, archived: true }) : undefined}
									/>
								</ShellDropdownMenuScope>
							</DropdownMenuContent>
						</DropdownMenu>

						<SessionDetailsToggleButton isOpenOverride={inspectorOpen} onToggle={onToggleInspector} />
					</>
				}
			/>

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
