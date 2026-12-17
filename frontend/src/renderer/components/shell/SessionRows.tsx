// Fork addition (Shell). Sharp-list session rows (project children and standalone
// Sessions section) reusing upstream status markers, unread tracking, hover
// previews, inline rename, pin/archive actions, and session context menu.

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { conversationQueryKey, conversationQueryOptions, refreshLocalConversationOnce, refreshRemoteConversationOnce } from "../../hooks/useConversation";
import { prefetchEditorHandoffState } from "../../hooks/useEditorHandoff";
import { hasTrustedApiBaseUrl } from "../../lib/api-client";
import { formatTimeTerse } from "../../lib/format-time";
import { getSessionRowIndicator } from "../../lib/session-presentation";
import { isArchivedSession } from "../../lib/standalone-archive";
import { cn } from "../../lib/utils";
import { useSessionReadStore, useSessionUnread, sessionReadKey } from "../../stores/session-read-store";
import { useSidebarOrderStore } from "../../stores/sidebar-order-store";
import { useUiStore } from "../../stores/ui-store";
import { isOrchestratorSession, sortedWorkerSessions, STANDALONE_WORKSPACE_ID, type WorkspaceSession, type WorkspaceSummary } from "../../types/workspace";
import { isBotSession } from "../../lib/bots";
import { SpinningIcon } from "../app-icons";
import { NAV_ROW_HIGHLIGHT_HOST_CLASS, NavRowHighlight } from "../NavRowHighlight";
import { SessionMarkerIcon } from "../SessionMarkerGlyph";
import { SessionPreviewCardAdapter } from "../SessionsBoardAdapters";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "../ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../ui/hover-card";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { ForkSessionMenuItems, ForkSessionRenameDialog, SHELL_MENU_WIDTH_CLASS, ShellDropdownMenuScope } from "./menus";
import { ShellIcons } from "./shell-icons";
import "./shell.css";

const STANDALONE_DEFAULT_CAP = 5;
const CHAT_PREFETCH_REST_MS = 100;

export interface SessionRowItemProps {
	session: WorkspaceSession;
	active: boolean;
	standalone?: boolean;
	onSelect: () => void;
	onPinToggle?: (session: WorkspaceSession) => void;
	onArchive?: (session: WorkspaceSession) => void;
}

function SessionRowGlyph({ session, active }: { session: WorkspaceSession; active: boolean }) {
	const indicator = getSessionRowIndicator(session);
	const unread = useSessionUnread(session);

	if (indicator === "working") {
		return (
			<span
				data-shell-status="working"
				className="flex size-[14px] shrink-0 items-center justify-center text-[var(--color-status-working)]"
			>
				<SpinningIcon icon={ShellIcons.LoaderCircle} className="size-[13px] animate-spin motion-reduce:animate-none" />
			</span>
		);
	}
	if (indicator === "input") {
		return (
			<span
				data-shell-status="input"
				className="flex size-[14px] shrink-0 items-center justify-center text-control font-bold leading-none text-[var(--color-status-in-review)]"
			>
				?
			</span>
		);
	}
	if (indicator === "attention") {
		return (
			<span
				data-shell-status="attention"
				className="flex size-[14px] shrink-0 items-center justify-center text-[var(--color-status-exited)]"
			>
				<ShellIcons.CircleAlert size={13} />
			</span>
		);
	}
	if (indicator === "review") {
		return (
			<span
				data-shell-status="review"
				className="flex size-[14px] shrink-0 items-center justify-center text-[var(--color-status-in-review)]"
			>
				<ShellIcons.CircleAlert size={13} />
			</span>
		);
	}
	if (indicator === "ready" || indicator === "merged") {
		return (
			<span data-shell-status={indicator} className="flex size-[14px] shrink-0 items-center justify-center">
				<SessionMarkerIcon marker={indicator} />
			</span>
		);
	}
	if (unread && !active) {
		return (
			<span data-shell-status="unread" className="flex size-[14px] shrink-0 items-center justify-center">
				<span className="size-[6px] rounded-full bg-muted-foreground" />
			</span>
		);
	}
	return (
		<span data-shell-status="read" className="flex size-[14px] shrink-0 items-center justify-center">
			<span className="size-[7px] rounded-full border-[1.3px] border-[var(--shell-faint)]" />
		</span>
	);
}

export function SessionRowItem({ session, active, standalone = false, onSelect, onPinToggle, onArchive }: SessionRowItemProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const markRead = useSessionReadStore((s) => s.markRead);
	const indicator = getSessionRowIndicator(session);
	const isUrgent = active || indicator === "working" || indicator === "input" || indicator === "attention";
	const timestamp = session.lastInteractionAt ?? session.lastUserMessageAt ?? session.updatedAt ?? session.createdAt;
	const age = timestamp ? formatTimeTerse(timestamp) : "";
	const hoverTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
	const menuPrefetchTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
	const [renameOpen, setRenameOpen] = useState(false);
	const canPrefetchChat = session.mode === "chat" && !session.cloud && !active;
	const canArchive = Boolean(onArchive) && session.isTerminated !== true && !session.cloud?.shared;

	useEffect(() => () => {
		clearTimeout(hoverTimerRef.current);
		clearTimeout(menuPrefetchTimerRef.current);
	}, []);

	const prefetchConversation = () => {
		if (!canPrefetchChat || (!session.hostId && !hasTrustedApiBaseUrl())) return;
		const cached = queryClient.getQueryState(conversationQueryKey(session.id, session.hostId));
		if (cached?.data !== undefined) {
			if (session.hostId) refreshRemoteConversationOnce(queryClient, session.id, session.hostId);
			else if (cached.isInvalidated) refreshLocalConversationOnce(queryClient, session.id);
			return;
		}
		void queryClient.prefetchInfiniteQuery(conversationQueryOptions(session.id, session.hostId));
	};

	const prefetchWhenResting = () => {
		if (!canPrefetchChat) return;
		clearTimeout(hoverTimerRef.current);
		hoverTimerRef.current = setTimeout(prefetchConversation, CHAT_PREFETCH_REST_MS);
	};

	useEffect(() => {
		if (!active) return;
		const updated = Date.parse(session.updatedAt);
		if (Number.isFinite(updated)) markRead(sessionReadKey(session), updated);
	}, [active, markRead, session]);

	const sessionMenuProps = {
		session,
		isCurrentSession: active,
		onOpen: onSelect,
		onRename: session.cloud?.shared ? undefined : () => setRenameOpen(true),
		onArchive: canArchive ? () => onArchive?.(session) : undefined,
	};

	const rowButton = (
		<div
			className={cn(
				"group/sess relative mx-2 flex h-[28px] w-[calc(100%-16px)] items-center rounded-md",
				active && "bg-[var(--color-interactive-active)]",
			)}
			data-session-row={session.id}
			onFocusCapture={() => prefetchEditorHandoffState(queryClient, session)}
			onPointerDownCapture={() => prefetchEditorHandoffState(queryClient, session)}
			onPointerEnter={() => {
				clearTimeout(menuPrefetchTimerRef.current);
				menuPrefetchTimerRef.current = setTimeout(() => prefetchEditorHandoffState(queryClient, session), CHAT_PREFETCH_REST_MS);
			}}
			onPointerLeave={() => clearTimeout(menuPrefetchTimerRef.current)}
		>
			<button
				type="button"
				aria-label={t("shell.openSession", { title: session.title || session.id })}
				data-active={active ? "true" : undefined}
				aria-current={active ? "page" : undefined}
				onMouseEnter={prefetchWhenResting}
				onMouseMove={canPrefetchChat ? prefetchWhenResting : undefined}
				onMouseLeave={() => clearTimeout(hoverTimerRef.current)}
				onFocus={prefetchConversation}
				onClick={onSelect}
				className={cn(
					NAV_ROW_HIGHLIGHT_HOST_CLASS,
					"relative flex h-full min-w-0 flex-1 items-center rounded-md pr-2 text-left text-control font-[450] leading-none transition-none select-none",
					standalone ? "gap-[11px] pl-[11px]" : "gap-2 pl-[34px]",
					active ? "text-foreground" : isUrgent ? "text-[var(--shell-row-text)]" : "text-muted-foreground",
				)}
			>
				{!active ? <NavRowHighlight /> : null}
				<span className="relative z-[1] flex shrink-0 items-center">
					<SessionRowGlyph session={session} active={active} />
				</span>
				<span className="relative z-[1] min-w-0 flex-1 truncate">{session.title || session.id}</span>
				<span className="shell-tabular relative z-[1] shrink-0 text-caption text-[var(--shell-faint)] group-hover/sess:hidden group-focus-within/sess:hidden">
					{age}
				</span>
			</button>
			<div className="absolute right-1.5 z-[2] hidden items-center gap-0.5 group-hover/sess:flex group-focus-within/sess:flex">
				{onPinToggle ? (
					<button
						type="button"
						aria-label={session.isPinned ? t("shell.unpin", "Unpin") : t("shell.pin", "Pin")}
						onClick={(e) => {
							e.stopPropagation();
							onPinToggle(session);
						}}
						className="grid size-5 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
					>
						<ShellIcons.Pin size={12} />
					</button>
				) : null}
				{canArchive ? (
					<button
						type="button"
						aria-label={t("shell.archive", "Archive")}
						onClick={(e) => {
							e.stopPropagation();
							onArchive?.(session);
						}}
						className="grid size-5 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
					>
						<ShellIcons.Archive size={12} />
					</button>
				) : null}
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<button
							type="button"
							aria-label={t("shell.menu.session.moreActions")}
							data-session-menu-trigger={session.id}
							onClick={(e) => e.stopPropagation()}
							className="grid size-5 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
						>
							<ShellIcons.EllipsisVertical size={13} />
						</button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start" side="right" className={SHELL_MENU_WIDTH_CLASS}>
						<ShellDropdownMenuScope>
							<ForkSessionMenuItems {...sessionMenuProps} />
						</ShellDropdownMenuScope>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
		</div>
	);

	return (
		<>
			<ContextMenu>
				<HoverCard openDelay={450} closeDelay={100}>
					<ContextMenuTrigger asChild>
						<HoverCardTrigger asChild>{rowButton}</HoverCardTrigger>
					</ContextMenuTrigger>
					<HoverCardContent side="right" align="start" sideOffset={8} className="w-auto border-0 bg-transparent p-0 shadow-none">
						<SessionPreviewCardAdapter session={session} />
					</HoverCardContent>
				</HoverCard>
				<ContextMenuContent className={SHELL_MENU_WIDTH_CLASS}>
					<ForkSessionMenuItems {...sessionMenuProps} />
				</ContextMenuContent>
			</ContextMenu>
			<ForkSessionRenameDialog open={renameOpen} onOpenChange={setRenameOpen} session={session} />
		</>
	);
}

export interface StandaloneSessionsSectionProps {
	workspace: WorkspaceSummary | undefined;
	activeSessionId?: string;
	onSelectSession: (sessionId: string) => void;
	onOpenArchive: () => void;
	onPinToggle?: (session: WorkspaceSession) => void;
	onArchive?: (session: WorkspaceSession) => void;
}

export function StandaloneSessionsSection({
	workspace,
	activeSessionId,
	onSelectSession,
	onOpenArchive,
	onPinToggle,
	onArchive,
}: StandaloneSessionsSectionProps) {
	const { t } = useTranslation();
	const requestNewTask = useUiStore((s) => s.requestNewTask);
	const [expanded, setExpanded] = useState(false);

	const visible = useMemo(() => {
		if (!workspace) return [];
		return sortedWorkerSessions(workspace.sessions).filter(
			(s) => !isOrchestratorSession(s) && !isBotSession(s) && s.isTerminated !== true,
		);
	}, [workspace]);

	const archivedCount = useMemo(() => {
		if (!workspace) return 0;
		return workspace.sessions.filter(
			(s) => !isOrchestratorSession(s) && !isBotSession(s) && isArchivedSession(s),
		).length;
	}, [workspace]);

	useEffect(() => {
		const ids = visible.map((s) => s.id);
		useSidebarOrderStore.getState().setSessionOrder(STANDALONE_WORKSPACE_ID, ids);
		return () => useSidebarOrderStore.getState().clearSessionOrder(STANDALONE_WORKSPACE_ID);
	}, [visible]);

	const pinnedCount = visible.filter((s) => s.isPinned).length;
	const cap = Math.max(STANDALONE_DEFAULT_CAP, pinnedCount);
	const listed = expanded ? visible : visible.slice(0, cap);
	const hiddenCount = Math.max(0, visible.length - listed.length);

	return (
		<section aria-label={t("shell.sessions.title", "Sessions")} className="mt-[14px]" data-testid="shell-sessions-section">
			<div className="mx-2 mb-0.5 flex h-[26px] items-center justify-between pl-[10px] pr-2 text-xs font-medium text-muted-foreground">
				<span>{t("shell.sessions.title", "Sessions")}</span>
				<Tooltip>
					<TooltipTrigger asChild>
						<button
							type="button"
							aria-label={t("shell.sessions.new", "New session")}
							onClick={() => requestNewTask(STANDALONE_WORKSPACE_ID)}
							className="grid size-5 place-items-center rounded-sm text-[var(--shell-faint)] hover:bg-accent hover:text-foreground"
						>
							<ShellIcons.Plus size={14} />
						</button>
					</TooltipTrigger>
					<TooltipContent side="right">{t("shell.sessions.new", "New session")}</TooltipContent>
				</Tooltip>
			</div>
			{listed.map((session) => (
				<SessionRowItem
					key={session.id}
					session={session}
					active={activeSessionId === session.id}
					standalone
					onSelect={() => onSelectSession(session.id)}
					onPinToggle={onPinToggle}
					onArchive={onArchive}
				/>
			))}
			{hiddenCount > 0 ? (
				<button
					type="button"
					onClick={() => setExpanded(true)}
					className="mx-2 flex h-[28px] w-[calc(100%-16px)] items-center pl-[36px] text-left text-control font-[450] text-[var(--shell-faint)] hover:text-muted-foreground"
				>
					{t("shell.showMoreCount", { count: hiddenCount, defaultValue: "Show {{count}} more" })}
				</button>
			) : null}
			{visible.length === 0 && archivedCount > 0 ? (
				<button
					type="button"
					onClick={onOpenArchive}
					className="mx-2 flex h-[28px] w-[calc(100%-16px)] items-center justify-between rounded-md pl-[11px] pr-2 text-control text-[var(--shell-faint)] hover:bg-[var(--color-interactive-hover)] hover:text-muted-foreground"
				>
					<span>{t("shell.archivedSessions", "Archived sessions")}</span>
					<span className="shell-tabular text-caption">{archivedCount}</span>
				</button>
			) : null}
		</section>
	);
}
