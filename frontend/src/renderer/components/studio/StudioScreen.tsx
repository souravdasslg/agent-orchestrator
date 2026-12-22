// Fork addition (Crew). Studio workspace: conversations rail (260px resizable,
// folding to a 48px strip below 1280px), the refitting floor (art unchanged),
// the 420px selection panel (Chat / Code / Room + Command card), one-line
// activity feed, and targeted room composer.
import { useRouter } from "@tanstack/react-router";
import { type CSSProperties, type FormEvent, lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ChevronDown, LogOut, MessagesSquare, PanelBottomClose, PictureInPicture2, Pin, Plus, Send, Users } from "@/components/app-icons";
import { useApproveCrewPlan, useCallCrewMember, useCrewHandoff, useCrewJobs, useCrewMembers, useCrewRooms, useDraftMessageId, usePostToCrewRoom } from "../../hooks/useCrew";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { aoBridge } from "../../lib/bridge";
import { mentionText } from "../../lib/cloud-mentions";
import { isOpenJob, jobToOpen, membersOnJob, nextWriterFor } from "../../lib/crew/crew-jobs";
import { crewAvailable } from "../../lib/crew/crew-scope";
import { clientForSessionHost } from "../../lib/host-clients";
import { isMacPlatform } from "../../lib/platform";
import { selectNeedsYou } from "../../lib/shell/needs-you";
import { isEditableElement, isManagedOverlayOpen, usePageEscape } from "../../lib/shell/page-escape";
import { shellEnabled } from "../../lib/shell/shell-flag";
import { FLOOR_CSS_VARS } from "../../lib/studio/floor-colors";
import { buildFloor, type FloorModel, type FloorPerson } from "../../lib/studio/floor-model";
import { type StudioSelection, useStudioSelectionStore } from "../../lib/studio/studio-selection";
import { studioBridge, useStudioWindow } from "../../lib/studio/studio-window";
import { cn } from "../../lib/utils";
import { sidebarOccupiesLayout, useUiStore } from "../../stores/ui-store";
import type { CrewJob, CrewMember } from "../../types/crew";
import { CrewFaceStack } from "../crew/CrewFace";
import "../shell/shell.css";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Input } from "../ui/input";
import { ShortcutCaps } from "../ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { LiveStudioAnswerPopover } from "./StudioAnswerPopover";
import type { StudioPenDropPayload } from "./floor/FloorOverlay";
import { StudioFeed } from "./StudioFeed";
import { StudioJobPanel } from "./StudioJobPanel";
import { StudioRail, type StudioNeedsYouItem } from "./StudioRail";
import { StudioSelectionPanel } from "./StudioSelectionPanel";
import "./studio.css";

/** The floor itself, with Three.js: loaded only when Studio opens. */
const StudioFloor = lazy(() => import("./floor/StudioFloor"));

type StudioMode = "main" | "window";

const RAIL_DEFAULT_WIDTH = 260;
const RAIL_MIN_WIDTH = 220;
const RAIL_MAX_WIDTH = 360;
const NARROW_BREAKPOINT = 1280;
const PANEL_WIDTH = 420;
const EMBEDDED_PANEL_WIDTH = 360;
const SHELL_SIDEBAR_WIDTH = 316;
const MIN_FLOOR_WIDTH = 560;

/** The macOS traffic lights sit over the bar, as over a full-screen artifact (SessionArtifactsView). */
const MAC_HEADER_CLASS = "min-h-traffic-light-clearance pl-(--size-titlebar-cluster-left) [html[data-native-fullscreen]_&]:min-h-9 [html[data-native-fullscreen]_&]:pl-1";
const dragStyle = isMacPlatform() ? ({ WebkitAppRegion: "drag" } as CSSProperties) : undefined;
const noDragStyle = isMacPlatform() ? ({ WebkitAppRegion: "no-drag" } as CSSProperties) : undefined;

export interface StudioScreenProps {
	projectId: string;
	mode: StudioMode;
	embeddedInShell?: boolean;
	/** In the main window: back to the board. */
	onExit?: () => void;
	/** The crew room, at a job when given; from the Studio window it opens in the main window. */
	onOpenRoom: (jobId?: string) => void;
	/** Opens a member's own session (or Browser tab) in the main window when available. */
	onOpenSession?: (sessionId: string, tab?: "chat" | "browser") => void;
	/** The start screen with Crew on. */
	onStartJob: () => void;
	onSwitchProject: (projectId: string) => void;
	/** Popover / selection escape overrides (used in tests and popover slice). */
	hasPopover?: boolean;
	onClosePopover?: () => void;
	hasSelection?: boolean;
	onClearSelection?: () => void;
	/** Optional job panel renderer wired in slice 6. */
	renderJobPanel?: (ctx: { job: CrewJob; overlay: boolean; onClose: () => void }) => ReactNode;
	/** Optional floor overlay popover renderer wired in slice 5. */
	renderFloorOverlay?: (ctx: {
		layout: import("../../lib/studio/floor-layout").FloorLayout;
		fit: number;
		popoverMemberId: string | null;
		closePopover: () => void;
	}) => ReactNode;
}

function seatAsks(job: CrewJob, memberId: string): boolean {
	return job.seats.some((seat) => seat.memberId === memberId && seat.waiting?.kind === "input");
}

export function StudioScreen({
	projectId,
	mode,
	embeddedInShell = false,
	onExit,
	onOpenRoom,
	onOpenSession,
	onStartJob,
	onSwitchProject,
	hasPopover,
	onClosePopover,
	hasSelection,
	onClearSelection,
	renderJobPanel,
	renderFloorOverlay,
}: StudioScreenProps) {
	const { t } = useTranslation();
	const workspaces = useWorkspaceQuery().data ?? [];
	const jobs = useCrewJobs(projectId).data ?? [];
	const members = useCrewMembers(projectId).data ?? [];
	const floor = useFloor(jobs, members);
	const rooms = useCrewRooms(jobs);
	const handoff = useCrewHandoff();
	const approvePlan = useApproveCrewPlan();
	const callMember = useCallCrewMember();

	const selection = useStudioSelectionStore((s) => s.selection);
	const locatedMemberId = useStudioSelectionStore((s) => s.locatedMemberId);
	const popover = useStudioSelectionStore((s) => s.popover);
	const popoverMemberId = popover?.memberId ?? null;
	const select = useStudioSelectionStore((s) => s.select);
	const clearSelection = useStudioSelectionStore((s) => s.clearSelection);
	const setLocated = useStudioSelectionStore((s) => s.setLocated);
	const openPopover = useStudioSelectionStore((s) => s.openPopover);
	const resetSelection = useStudioSelectionStore((s) => s.reset);

	// Reset selection when switching projects or unmounting.
	useEffect(() => {
		resetSelection();
		return () => resetSelection();
	}, [projectId, resetSelection]);

	const [windowWidth, setWindowWidth] = useState(() => (typeof window !== "undefined" ? window.innerWidth : 1440));
	const [railWidth, setRailWidth] = useState(RAIL_DEFAULT_WIDTH);
	const [activeJobId, setActiveJobId] = useState<string | null>(null);
	const [callMenuJobId, setCallMenuJobId] = useState<string | null>(null);
	const composerInputRef = useRef<HTMLInputElement | null>(null);
	const railResizeCleanupRef = useRef<(() => void) | null>(null);
	const [needsCycleIdx, setNeedsCycleIdx] = useState(0);

	useEffect(() => () => railResizeCleanupRef.current?.(), []);

	useEffect(() => {
		setActiveJobId(null);
	}, [projectId]);

	useEffect(() => {
		const onResize = () => setWindowWidth(window.innerWidth);
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	const shellOn = embeddedInShell || shellEnabled();
	const showRail = !embeddedInShell;
	const shellSidebarOpen = useUiStore(sidebarOccupiesLayout);
	const narrow = windowWidth < NARROW_BREAKPOINT;
	const effectiveRailWidth = showRail ? (narrow ? 48 : railWidth) : 0;
	const availableWidth = embeddedInShell && shellSidebarOpen ? Math.max(0, windowWidth - SHELL_SIDEBAR_WIDTH) : windowWidth;
	const panelWidth = embeddedInShell ? EMBEDDED_PANEL_WIDTH : PANEL_WIDTH;
	const panelOverlay = availableWidth - effectiveRailWidth - panelWidth < MIN_FLOOR_WIDTH;

	const job = jobToOpen(jobs);
	const openJobs = useMemo(() => jobs.filter(isOpenJob), [jobs]);
	const activeJob = useMemo(
		() => (activeJobId ? jobs.find((j) => j.id === activeJobId) : undefined) ?? job,
		[activeJobId, jobs, job],
	);

	const projectWorkspace = useMemo(
		() => workspaces.find((w) => w.id === projectId) ?? { id: projectId, name: projectId, path: "", sessions: [] },
		[workspaces, projectId],
	);

	const needsYouItems = useMemo<StudioNeedsYouItem[]>(() => {
		const byId = new Map(members.map((m) => [m.id, m]));
		const selected = selectNeedsYou([projectWorkspace], { [projectId]: jobs });
		const items: StudioNeedsYouItem[] = [];
		for (const item of selected) {
			if (item.group === "crew_plan" && item.jobId) {
				items.push({
					id: item.id,
					kind: "plan",
					jobId: item.jobId,
					memberId: "captain",
					title: t("studio.needs.plan", { title: item.title, defaultValue: "Plan: {{title}}" }),
					timestamp: item.timestamp,
				});
			} else if (item.group === "input" && item.jobId && item.memberIds?.[0]) {
				const memberId = item.memberIds[0];
				const m = byId.get(memberId);
				items.push({
					id: item.id,
					kind: "question",
					jobId: item.jobId,
					memberId,
					sessionId: item.sessionId,
					title: t("studio.needs.asks", { name: m?.name ?? memberId, defaultValue: "{{name}} asks" }),
					timestamp: item.timestamp,
				});
			} else if (item.sessionId) {
				items.push({
					id: item.id,
					kind: "session",
					sessionId: item.sessionId,
					title: item.title,
					timestamp: item.timestamp,
				});
			}
		}
		return items;
	}, [projectWorkspace, projectId, jobs, members, t]);

	const waitingMemberIds = useMemo(
		() => new Set(needsYouItems.filter((i) => i.kind === "question" && i.memberId).map((i) => i.memberId!)),
		[needsYouItems],
	);

	const selectedMember = useMemo(
		() => (selection?.kind === "member" ? members.find((m) => m.id === selection.memberId) : undefined),
		[selection, members],
	);
	const selectedJob = useMemo(() => {
		if (selection?.kind === "job") return jobs.find((j) => j.id === selection.jobId) ?? openJobs[0] ?? activeJob;
		if (selection?.kind === "member") {
			const bySelection = selection.jobId ? jobs.find((j) => j.id === selection.jobId) : undefined;
			if (bySelection) return bySelection;
			return openJobs.find((j) => j.seats.some((s) => s.memberId === selection.memberId)) ?? activeJob;
		}
		return undefined;
	}, [selection, jobs, openJobs, activeJob]);

	const selectedSeat = useMemo(
		() => (selectedMember && selectedJob ? selectedJob.seats.find((s) => s.memberId === selectedMember.id) : undefined),
		[selectedMember, selectedJob],
	);

	const composerJob =
		(selectedJob && isOpenJob(selectedJob) ? selectedJob : undefined) ??
		(activeJob && isOpenJob(activeJob) ? activeJob : undefined) ??
		(job && isOpenJob(job) ? job : undefined);

	const effectiveHasPopover = hasPopover ?? Boolean(popoverMemberId);
	const effectiveHasSelection = hasSelection ?? Boolean(selection);
	const closePopoverFn = useCallback(() => {
		if (onClosePopover) onClosePopover();
		else openPopover(null);
	}, [onClosePopover, openPopover]);
	const clearSelectionFn = useCallback(() => {
		if (onClearSelection) onClearSelection();
		else clearSelection();
	}, [onClearSelection, clearSelection]);

	const handleSelectNeedsYou = useCallback(
		(item: StudioNeedsYouItem) => {
			if (item.kind === "question" && item.memberId) {
				clearSelection();
				openPopover({ memberId: item.memberId, jobId: item.jobId });
			} else if (item.kind === "plan" && item.jobId) {
				select({ kind: "job", jobId: item.jobId });
			} else if (item.kind === "session" && item.sessionId) {
				onOpenSession?.(item.sessionId);
			}
		},
		[clearSelection, select, openPopover, onOpenSession],
	);

	const handleStopTurn = useCallback(
		(sessionId: string) => {
			const session = projectWorkspace.sessions.find((s) => s.id === sessionId);
			void clientForSessionHost(session?.hostId)
				.POST("/api/v1/sessions/{sessionId}/conversation/interrupt", {
					params: { path: { sessionId } },
				})
				.catch(() => undefined);
		},
		[projectWorkspace.sessions],
	);

	const cycleNeedsYou = useCallback(() => {
		if (needsYouItems.length === 0) return;
		const idx = needsCycleIdx % needsYouItems.length;
		handleSelectNeedsYou(needsYouItems[idx]);
		setNeedsCycleIdx(idx + 1);
	}, [needsYouItems, needsCycleIdx, handleSelectNeedsYou]);

	const handleOpenInApp = useCallback(
		(_member: CrewMember, sessionId?: string, jobId?: string, tab?: "chat" | "browser") => {
			if (sessionId && onOpenSession) {
				onOpenSession(sessionId, tab);
				return;
			}
			onOpenRoom(jobId ?? activeJob?.id);
		},
		[onOpenSession, onOpenRoom, activeJob?.id],
	);

	const router = useRouter({ warn: false });

	// Keyboard shortcuts when focus is not in a text field and no managed overlay is open.
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || isEditableElement(event.target)) return;
			if (event.key === "Escape") {
				if (effectiveHasPopover && !isManagedOverlayOpen()) {
					event.preventDefault();
					closePopoverFn();
				}
				return;
			}
			if (isManagedOverlayOpen()) return;
			if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey && needsYouItems.length > 0) {
				event.preventDefault();
				cycleNeedsYou();
				return;
			}
			if ((event.key === "[" || event.key === "]") && members.length > 0) {
				event.preventDefault();
				const curIdx = selectedMember ? members.findIndex((m) => m.id === selectedMember.id) : -1;
				const nextIdx =
					event.key === "]"
						? (curIdx + 1) % members.length
						: (curIdx - 1 + members.length) % members.length;
				const target = members[nextIdx];
				const targetJob = openJobs.find((j) => j.seats.some((s) => s.memberId === target.id));
				select({ kind: "member", memberId: target.id, jobId: targetJob?.id });
				return;
			}
			const isInteractive =
				event.target instanceof HTMLElement &&
				Boolean(event.target.closest('button, a, [role="button"], [role="tab"], [role="menuitem"], [role="menuitemradio"]'));
			if (event.key === "Enter" && !isInteractive && !event.metaKey && !event.ctrlKey && composerInputRef.current) {
				event.preventDefault();
				composerInputRef.current.focus();
				return;
			}
			// Command-card single-letter hotkeys when a member or crew session is selected.
			if (!event.metaKey && !event.ctrlKey && !event.altKey) {
				const lower = event.key.toLowerCase();
				if (selectedMember) {
					if (lower === "m" && composerInputRef.current) {
						event.preventDefault();
						composerInputRef.current.focus();
					} else if (lower === "o") {
						event.preventDefault();
						handleOpenInApp(selectedMember, selectedSeat?.sessionId, selectedJob?.id);
					} else if (lower === "a" && selectedMember.role === "captain" && selectedJob?.phase === "awaiting_approval" && !approvePlan.isPending) {
						event.preventDefault();
						approvePlan.mutate(selectedJob.id);
					} else if (lower === "r" && selectedMember.role === "captain" && selectedJob?.phase === "awaiting_approval") {
						event.preventDefault();
						onOpenRoom(selectedJob.id);
					} else if (lower === "c" && selectedSeat?.standby && selectedJob && !callMember.isPending) {
						event.preventDefault();
						callMember.mutate({ jobId: selectedJob.id, memberId: selectedMember.id });
					} else if (lower === "s" && selectedSeat?.state === "working" && selectedSeat.sessionId) {
						event.preventDefault();
						handleStopTurn(selectedSeat.sessionId);
					} else if (lower === "p" && selectedJob && selectedJob.phase === "running" && selectedJob.pen === selectedMember.id) {
						const nextW = nextWriterFor(selectedJob, selectedMember.id, members);
						if (nextW) {
							event.preventDefault();
							handoff.mutate({ jobId: selectedJob.id, toMemberId: nextW.id });
						}
					}
				} else if (selection?.kind === "job" && selectedJob) {
					if (lower === "r") {
						event.preventDefault();
						onOpenRoom(selectedJob.id);
					} else if (lower === "c" && isOpenJob(selectedJob)) {
						if (membersOnJob(selectedJob, members).length < members.length) {
							event.preventDefault();
							setCallMenuJobId(selectedJob.id);
						}
					} else if (lower === "g" && selectedJob.prUrl) {
						event.preventDefault();
						void aoBridge.app.openExternal(selectedJob.prUrl);
					}
				}
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [
		effectiveHasPopover,
		closePopoverFn,
		needsYouItems.length,
		cycleNeedsYou,
		members,
		selectedMember,
		selectedSeat,
		selectedJob,
		selection,
		openJobs,
		select,
		handleOpenInApp,
		handleStopTurn,
		approvePlan,
		callMember,
		handoff,
		onOpenRoom,
	]);

	const startRailResize = (event: React.PointerEvent<HTMLDivElement>) => {
		event.preventDefault();
		railResizeCleanupRef.current?.();
		const startX = event.clientX;
		const startW = railWidth;
		const onMove = (ev: PointerEvent) => {
			const next = Math.max(RAIL_MIN_WIDTH, Math.min(RAIL_MAX_WIDTH, startW + (ev.clientX - startX)));
			setRailWidth(next);
		};
		const cleanup = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", cleanup);
			window.removeEventListener("pointercancel", cleanup);
			if (railResizeCleanupRef.current === cleanup) {
				railResizeCleanupRef.current = null;
			}
		};
		railResizeCleanupRef.current = cleanup;
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", cleanup);
		window.addEventListener("pointercancel", cleanup);
	};

	const handleSelectMemberFromFloor = useCallback(
		(memberId: string, jobId?: string) => {
			if (waitingMemberIds.has(memberId)) {
				clearSelection();
				const waitingJob =
					jobs.find((j) => j.id === jobId && seatAsks(j, memberId)) ?? openJobs.find((j) => seatAsks(j, memberId));
				openPopover({ memberId, jobId: waitingJob?.id ?? jobId });
				return;
			}
			select({ kind: "member", memberId, jobId });
		},
		[clearSelection, jobs, openJobs, select, openPopover, waitingMemberIds],
	);

	const handlePenDrop = useCallback(
		({ jobId, toMemberId }: StudioPenDropPayload) => {
			const targetJob = openJobs.find((j) => j.id === jobId && j.phase === "running" && j.pen && j.pen !== toMemberId);
			if (!targetJob) return;
			const targetSeat = targetJob.seats.find((s) => s.memberId === toMemberId && !s.standby);
			const targetMember = members.find((m) => m.id === toMemberId && m.access === "writes");
			if (!targetSeat || !targetMember) return;
			handoff.mutate({ jobId: targetJob.id, toMemberId });
		},
		[openJobs, members, handoff],
	);

	usePageEscape({
		enabled: mode === "main" || effectiveHasSelection,
		onDismissLayer: () => {
			if (!effectiveHasSelection) return false;
			clearSelectionFn();
			return true;
		},
		onNavigateBack: mode === "main" ? (embeddedInShell ? (router ? undefined : onExit) : onExit) : () => undefined,
	});

	const overlayMain = mode === "main" && !embeddedInShell;
	const screen = (
		<div
			className={
				overlayMain
					? "fixed inset-0 z-overlay flex flex-col bg-background outline-none"
					: embeddedInShell
						? "relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background outline-none"
						: "relative flex h-screen flex-col bg-background"
			}
			role={overlayMain ? "dialog" : "main"}
			aria-modal={overlayMain ? true : undefined}
			aria-label={t("studio.title")}
			data-page-escape-root=""
			data-testid="studio"
			data-studio-mode={mode}
			data-studio-embedded={embeddedInShell ? "true" : undefined}
			style={FLOOR_CSS_VARS}
		>
			<header
				className={cn(
					"studio-bar relative z-10 flex h-[48px] shrink-0 items-center gap-2.5 border-b border-border bg-sidebar px-3.5",
					!embeddedInShell && isMacPlatform() && MAC_HEADER_CLASS,
				)}
				style={embeddedInShell ? undefined : dragStyle}
			>
				{embeddedInShell ? (
					<CrewSessionSwitcher
						jobs={jobs}
						activeJob={activeJob}
						members={members}
						onSwitch={(jobId) => {
							setActiveJobId(jobId);
							if (selection?.kind === "job") select({ kind: "job", jobId });
						}}
					/>
				) : (
					<ProjectSwitcher projectId={projectId} members={members} onSwitch={onSwitchProject} />
				)}

				{needsYouItems.length > 0 ? (
					<button
						type="button"
						style={noDragStyle}
						data-testid="studio-needs-you-pill"
						onClick={cycleNeedsYou}
						className="studio-needs-pill inline-flex h-[30px] items-center gap-1.5 rounded-md bg-[rgba(245,158,11,0.12)] px-2.5 text-control font-medium text-[var(--color-status-in-review)] hover:bg-[rgba(245,158,11,0.2)]"
					>
						<span className="studio-needs-mark font-bold">?</span>
						<span>{t("studio.needsYouPill", { count: needsYouItems.length, defaultValue: "Needs you {{count}}" })}</span>
						<ShortcutCaps keys={["Tab"]} />
					</button>
				) : null}

				<div className="flex-1" />

				<div className="workspace-topbar-actions flex shrink-0 items-center gap-1.5" style={noDragStyle}>
					<Button
						type="button"
						size="sm"
						variant="quiet"
						data-testid="studio-open-crew-session"
						onClick={() => onOpenRoom(selectedJob?.id ?? activeJob?.id)}
					>
						{shellOn ? (
							<Users className="size-icon-sm text-muted-foreground" aria-hidden="true" />
						) : (
							<MessagesSquare className="size-icon-sm text-muted-foreground" aria-hidden="true" />
						)}
						<span>{shellOn ? t("studio.openCrewSession") : t("studio.openRoom")}</span>
					</Button>
					{mode === "main" ? (
						<MainWindowActions projectId={projectId} onExit={onExit} embeddedInShell={embeddedInShell} />
					) : (
						<StudioWindowActions />
					)}
				</div>
			</header>

			<div className="studio-body relative flex min-h-0 flex-1 overflow-hidden">
				{showRail ? (
					<>
						<StudioRail
							jobs={jobs}
							members={members}
							needsYou={needsYouItems}
							selection={selection}
							narrow={narrow}
							width={railWidth}
							shellOn={shellOn}
							onSelect={(next) => select(next)}
							onSelectNeedsYou={handleSelectNeedsYou}
							onLocate={setLocated}
						/>
						{!narrow ? (
							<div
								role="separator"
								aria-orientation="vertical"
								onPointerDown={startRailResize}
								onDoubleClick={() => setRailWidth(RAIL_DEFAULT_WIDTH)}
								className="w-1 shrink-0 cursor-col-resize bg-transparent hover:bg-border"
							/>
						) : null}
					</>
				) : null}

				<div className="studio-floor-column relative flex min-w-0 flex-1 flex-col overflow-hidden">
					<div className="studio-stage-wrap relative flex min-h-0 flex-1 flex-col overflow-hidden">
						<div className="studio-stage-frame relative min-h-0 flex-1 overflow-hidden" data-testid="studio-floor">
							{shellOn && activeJob ? (
								<span className="studio-floor-label" data-testid="studio-floor-label">
									{`${projectWorkspace.name} · ${activeJob.title}`}
								</span>
							) : null}
							<Suspense fallback={null}>
								<StudioFloor
									floor={floor}
									jobs={jobs}
									members={members}
									rooms={rooms}
									onOpenRoom={onOpenRoom}
									selectedMemberId={selection?.kind === "member" ? selection.memberId : null}
									selectedJobId={selection?.kind === "job" ? selection.jobId : null}
									locatedMemberId={locatedMemberId}
									waitingMemberIds={waitingMemberIds}
									onSelectMember={handleSelectMemberFromFloor}
									onSelectJob={(jobId) => select({ kind: "job", jobId })}
									onPenDrop={handlePenDrop}
									overlaySlot={
										renderFloorOverlay || popoverMemberId
											? ({ layout, fit, stageWidth, stageHeight }) => {
													if (renderFloorOverlay) {
														return renderFloorOverlay({
															layout,
															fit,
															popoverMemberId,
															closePopover: closePopoverFn,
														});
													}
													if (!popover) return null;
													const pMember = members.find((m) => m.id === popover.memberId);
													const pJob =
														(popover.jobId ? jobs.find((j) => j.id === popover.jobId) : undefined) ??
														openJobs.find((j) => seatAsks(j, popover.memberId)) ??
														openJobs.find((j) => j.seats.some((s) => s.memberId === popover.memberId)) ??
														activeJob;
													if (!pMember || !pJob) return null;
													const pSeat = pJob.seats.find((s) => s.memberId === popover.memberId);
													return (
														<LiveStudioAnswerPopover
															key={`${pMember.id}:${pJob.id}`}
															projectId={projectId}
															member={pMember}
															job={pJob}
															seat={pSeat}
															layout={layout}
															fit={fit}
															stageWidth={stageWidth}
															stageHeight={stageHeight}
															onAnswerInChat={() => {
																openPopover(null);
																select({ kind: "member", memberId: pMember.id, jobId: pJob.id });
															}}
															onClose={closePopoverFn}
														/>
													);
												}
											: undefined
									}
								/>
							</Suspense>
							<FloorPeopleList floor={floor} jobs={jobs} members={members} />
						</div>
					</div>

					<StudioFeed jobs={jobs} rooms={rooms} members={members} onSelect={(next: StudioSelection) => select(next)} />

					<footer className="studio-footer relative flex h-[56px] shrink-0 items-center gap-3 border-t border-border bg-background px-3.5">
						{composerJob ? (
							<RoomComposer
								key={composerJob.id}
								job={composerJob}
								targetMember={selectedMember}
								inputRef={composerInputRef}
							/>
						) : (
							<>
								<div className="flex-1" />
								<Button type="button" variant="primary" onClick={onStartJob}>
									<Plus className="size-icon-md" aria-hidden="true" />
									<span>{shellOn ? t("studio.startCrewSession") : t("studio.startJob")}</span>
								</Button>
							</>
						)}
					</footer>
				</div>

				{selectedMember ? (
					<StudioSelectionPanel
						key={selectedMember.id}
						projectId={projectId}
						member={selectedMember}
						members={members}
						job={selectedJob}
						seat={selectedSeat}
						mode={mode}
						shellOn={shellOn}
						overlay={panelOverlay}
						onClose={clearSelectionFn}
						onMessageMember={() => composerInputRef.current?.focus()}
						onOpenInApp={handleOpenInApp}
						onOpenRoom={onOpenRoom}
						onStopTurn={handleStopTurn}
					/>
				) : selection?.kind === "job" && selectedJob ? (
					renderJobPanel ? (
						renderJobPanel({ job: selectedJob, overlay: panelOverlay, onClose: clearSelectionFn })
					) : (
						<StudioJobPanel
							key={selectedJob.id}
							projectId={projectId}
							job={selectedJob}
							members={members}
							mode={mode}
							shellOn={shellOn}
							overlay={panelOverlay}
							callMenuOpen={callMenuJobId === selectedJob.id}
							onCallMenuOpenChange={(open) => setCallMenuJobId(open ? selectedJob.id : null)}
							onClose={clearSelectionFn}
							onOpenRoom={onOpenRoom}
							onOpenSession={onOpenSession}
						/>
					)
				) : null}
			</div>
		</div>
	);
	return overlayMain ? createPortal(screen, document.body) : screen;
}

/** The floor for the jobs and crew, keeping each job's island from the floor before. */
function useFloor(jobs: readonly CrewJob[], members: readonly CrewMember[]): FloorModel {
	"use no memo";
	const previous = useRef<FloorModel | undefined>(undefined);
	return useMemo(() => {
		const next = buildFloor(jobs, members, previous.current);
		previous.current = next;
		return next;
	}, [jobs, members]);
}

function IconAction({ label, pressed, onClick, children }: { label: string; pressed?: boolean; onClick: () => void; children: ReactNode }) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button type="button" size="icon-sm" variant="quiet" aria-label={label} aria-pressed={pressed} onClick={onClick}>
					{children}
				</Button>
			</TooltipTrigger>
			<TooltipContent side="bottom">{label}</TooltipContent>
		</Tooltip>
	);
}

/** The main window's bar: Pop out (desktop app only), plus Exit studio when standalone. */
function MainWindowActions({ projectId, onExit, embeddedInShell = false }: { projectId: string; onExit?: () => void; embeddedInShell?: boolean }) {
	const { t } = useTranslation();
	const bridge = studioBridge();
	if (embeddedInShell) {
		return bridge ? (
			<Button
				type="button"
				size="sm"
				variant="quiet"
				data-testid="studio-pop-out"
				onClick={() => void bridge.popOut(projectId)}
			>
				<PictureInPicture2 className="size-icon-sm text-muted-foreground" aria-hidden="true" />
				<span>{t("studio.popOut")}</span>
			</Button>
		) : null;
	}
	return (
		<>
			{bridge ? (
				<IconAction
					label={t("studio.popOut")}
					onClick={() => {
						void bridge.popOut(projectId).then(() => onExit?.(), () => undefined);
					}}
				>
					<PictureInPicture2 className="size-icon-md" aria-hidden="true" />
				</IconAction>
			) : null}
			<span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
			<Button type="button" size="sm" variant="quiet" onClick={onExit}>
				<LogOut className="size-icon-md" aria-hidden="true" />
				<span>{t("studio.exit")}</span>
				<ShortcutCaps keys={["esc"]} />
			</Button>
		</>
	);
}

/** The Studio window's bar: Keep on top, then Dock back. */
function StudioWindowActions() {
	const { t } = useTranslation();
	const bridge = studioBridge();
	const { keepOnTop } = useStudioWindow();
	if (!bridge) return null;
	return (
		<>
			<IconAction label={t("studio.keepOnTop")} pressed={keepOnTop} onClick={() => void bridge.setKeepOnTop(!keepOnTop)}>
				<Pin className="size-icon-md" aria-hidden="true" />
			</IconAction>
			<span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
			<Button type="button" size="sm" variant="quiet" onClick={() => void bridge.dockBack()}>
				<PanelBottomClose className="size-icon-md" aria-hidden="true" />
				<span>{t("studio.dockBack")}</span>
			</Button>
		</>
	);
}

/** Crew session switcher in the Studio sub-bar when embedded inside a project tab. */
function CrewSessionSwitcher({
	jobs,
	activeJob,
	members,
	onSwitch,
}: {
	jobs: readonly CrewJob[];
	activeJob?: CrewJob;
	members: readonly CrewMember[];
	onSwitch: (jobId: string) => void;
}) {
	const { t } = useTranslation();
	const seatMembers = useMemo(() => {
		if (!activeJob) return members;
		const seated = membersOnJob(activeJob, members);
		return seated.length > 0 ? seated : members;
	}, [activeJob, members]);

	const title = activeJob?.title ?? t("studio.noCrewSession");
	if (jobs.length === 0) {
		return (
			<div
				data-testid="studio-crew-session-switcher"
				className="studio-session-pill inline-flex h-[30px] items-center gap-2 px-2.5 text-control text-muted-foreground"
			>
				<CrewFaceStack members={members} max={3} />
				<span className="max-w-64 truncate">{title}</span>
			</div>
		);
	}

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					type="button"
					size="sm"
					variant="secondary"
					data-testid="studio-crew-session-switcher"
					className="studio-session-pill pointer-events-auto h-[30px] gap-2 rounded-md"
					aria-label={t("studio.switchCrewSession", { title })}
				>
					<CrewFaceStack members={seatMembers} max={3} />
					<span className="max-w-64 truncate font-medium">{title}</span>
					<ChevronDown className="size-icon-sm text-muted-foreground" aria-hidden="true" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start">
				<DropdownMenuRadioGroup value={activeJob?.id ?? ""} onValueChange={(id) => id && onSwitch(id)}>
					{jobs.map((item) => (
						<DropdownMenuRadioItem key={item.id} value={item.id}>
							{item.title}
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** The project's crew and name pill in the top bar (pop-out window and shell-off mode). */
function ProjectSwitcher({ projectId, members, onSwitch }: { projectId: string; members: readonly CrewMember[]; onSwitch: (projectId: string) => void }) {
	const { t } = useTranslation();
	const projects = (useWorkspaceQuery().data ?? []).filter(crewAvailable);
	const name = projects.find((project) => project.id === projectId)?.name ?? projectId;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button type="button" size="sm" variant="secondary" className="pointer-events-auto h-[30px] gap-2 rounded-md" style={noDragStyle} aria-label={t("studio.switchProject", { name })}>
					<CrewFaceStack members={members} max={3} />
					<span className="max-w-64 truncate font-medium">{name}</span>
					<ChevronDown className="size-icon-sm text-muted-foreground" aria-hidden="true" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start">
				<DropdownMenuRadioGroup value={projectId} onValueChange={(id) => id !== projectId && onSwitch(id)}>
					{projects.map((project) => (
						<DropdownMenuRadioItem key={project.id} value={project.id}>{project.name}</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** Posts to the selected job's room; when a member is selected, adds their @mention automatically. */
function RoomComposer({
	job,
	targetMember,
	inputRef,
}: {
	job: CrewJob;
	targetMember?: CrewMember;
	inputRef: React.RefObject<HTMLInputElement | null>;
}) {
	const { t } = useTranslation();
	const post = usePostToCrewRoom(job.id);
	const [text, setText] = useState("");
	const clientMessageId = useDraftMessageId(text, targetMember?.id);
	const placeholder = targetMember
		? t("studio.composer.messageMember", { name: targetMember.name, defaultValue: "Message {{name}}" })
		: t("crew.room.placeholder");

	const submit = (event: FormEvent) => {
		event.preventDefault();
		const body = text.trim();
		if (!body || post.isPending) return;
		const finalBody =
			targetMember && !body.toLowerCase().includes(`@${targetMember.name.toLowerCase()}`)
				? `${mentionText(targetMember)} ${body}`
				: body;
		const mentions = targetMember ? [targetMember.id] : undefined;
		post.mutate({ text: finalBody, mentions, clientMessageId }, { onSuccess: () => setText("") });
	};
	return (
		<form className="flex w-full items-center gap-2" onSubmit={submit}>
			<Input
				ref={inputRef}
				aria-label={placeholder}
				className="h-[34px] flex-1 rounded-lg"
				onChange={(event) => setText(event.target.value)}
				placeholder={placeholder}
				value={text}
			/>
			<Button type="submit" size="icon-sm" variant="secondary" aria-label={t("studio.send")} disabled={!text.trim() || post.isPending}>
				<Send className="size-icon-md" aria-hidden="true" />
			</Button>
		</form>
	);
}

/** Who is where on the floor, for screen readers: the floor itself is a picture. */
function FloorPeopleList({ floor, jobs, members }: { floor: FloorModel; jobs: readonly CrewJob[]; members: readonly CrewMember[] }) {
	const { t } = useTranslation();
	const titleOf = (jobId: string) => jobs.find((job) => job.id === jobId)?.title ?? "";
	const line = (person: FloorPerson) => {
		const name = members.find((member) => member.id === person.memberId)?.name ?? person.memberId;
		const state = person.state === "free" ? "" : person.state === "ready" ? t("studio.approved") : t(`crew.state.${person.state}`);
		switch (person.place.kind) {
			case "island":
				return t("studio.where.island", { name, state, job: titleOf(person.place.jobId) });
			case "room":
				return t("studio.where.room", { name, state, job: titleOf(person.place.jobId) });
			case "yourDesk":
				return t("studio.where.yourDesk", { name, job: titleOf(person.place.jobId) });
			case "lounge":
				return person.place.jobId ? t("studio.where.sofa", { name, state, job: titleOf(person.place.jobId) }) : t("studio.where.lounge", { name });
		}
	};
	return (
		<ul className="sr-only" aria-label={t("studio.people")}>
			{floor.people.map((person) => <li key={person.memberId}>{line(person)}</li>)}
		</ul>
	);
}
