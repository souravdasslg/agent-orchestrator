// Fork addition (Shell). Bridge notifications popover: day-grouped list,
// unread wash/dot, inline Answer dock using the unified Needs you answer path,
// PR notification landing on session Details > Pull request, and Needs you link.

import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	ArrowUpRight,
	AtSign,
	Bell,
	CalendarClock,
	Check,
	CheckCheck,
	CircleAlert,
	GitMerge,
	GitPullRequest,
	GitPullRequestArrow,
	GitPullRequestClosed,
	LoaderCircle,
	MessageSquare,
	MessageSquareDiff,
	ShieldAlert,
	X,
} from "@/components/app-icons";
import { useConversation, useConversationCommands } from "../../hooks/useConversation";
import { useSwipeToDismiss } from "../../hooks/useSwipeToDismiss";
import { workspaceQueryKeyForHost } from "../../hooks/useWorkspaceQuery";
import { formatTimeCompact } from "../../lib/format-time";
import { LOCAL_HOST, refKey, sessionUiKey, type HostId } from "../../lib/hosts";
import type { NotificationDTO } from "../../lib/notifications";
import { isPullRequestNotification } from "../../lib/shell/fork-menu-commands";
import {
	buildNeedsYouAnswerContent,
	parseNeedsYouQuestion,
} from "../../lib/shell/needs-you-question";
import { useNeedsYou } from "../../lib/shell/use-needs-you";
import { activeTurn } from "../../types/conversation";
import { latestPendingInteraction, providerLive } from "../chat/ChatWorkspace";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Pressable } from "../ui/pressable";
import "./states-and-system.css";

export interface ShellNotificationEntry {
	hostId: HostId;
	label: string;
	notification: NotificationDTO;
}

export interface ShellNotificationSessionMeta {
	projectId: string;
	projectName: string;
	sessionName: string;
}

export interface ShellNotificationsPopoverContentProps {
	entries: readonly ShellNotificationEntry[];
	highlightedIds: ReadonlySet<string>;
	unreadCount: number;
	isLoading: boolean;
	isLoadFailed: boolean;
	isFetchingNextPage: boolean;
	isFetchNextPageError: boolean;
	clearingAll: boolean;
	clearingNotificationIds: ReadonlySet<string>;
	restoringSessionId?: string;
	markReadError: string | null;
	actionError: string | null;
	workspaceError: boolean;
	sessionsReady: boolean;
	loadedRemoteSessionIds: ReadonlySet<string>;
	terminatedIds: ReadonlySet<string>;
	sessionMeta: ReadonlyMap<string, ShellNotificationSessionMeta>;
	remoteEarlierControls?: React.ReactNode;
	onClearAll: () => void;
	onClearOne: (notification: NotificationDTO, hostId: HostId) => Promise<boolean>;
	onOpenSession: (notification: NotificationDTO, hostId: HostId) => void;
	onOpenPullRequest: (notification: NotificationDTO, hostId: HostId) => void;
	onRestore: (notification: NotificationDTO, hostId: HostId) => void;
	onRetryMarkRead: () => void;
	onRetryWorkspace: () => void;
	onRetryLoad: () => void;
	onFetchNextPage: () => void;
	onScrollList: (event: React.UIEvent<HTMLDivElement>) => void;
	onClosePanel: () => void;
}

type DayBucket = "today" | "yesterday" | "earlier";

function dayBucketFor(isoDate: string, nowMs: number): DayBucket {
	const parsed = Date.parse(isoDate);
	if (Number.isNaN(parsed)) return "earlier";
	const now = new Date(nowMs);
	const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
	if (parsed >= startOfToday) return "today";
	const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
	if (parsed >= startOfYesterday) return "yesterday";
	return "earlier";
}

function notificationTone(type: string): "ok" | "hot" | "accent" | "warn" | "muted" {
	switch (type) {
		case "needs_input":
		case "browser_approval":
		case "automation_run_skipped":
			return "warn";
		case "ready_to_merge":
		case "review_completed":
		case "agent_completed":
		case "automation_run_completed":
			return "ok";
		case "agent_failed":
		case "review_feedback":
		case "review_changes_requested":
		case "automation_run_failed":
			return "hot";
		case "pr_merged":
		case "pr_opened":
		case "aside_reply":
		case "mentioned":
			return "accent";
		default:
			return "muted";
	}
}

function NotificationLeadingGlyph({ type }: { type: string }) {
	if (type === "needs_input") {
		return <span className="bhq-ni-q" aria-hidden="true">?</span>;
	}
	const tone = notificationTone(type);
	let Icon = Bell;
	switch (type) {
		case "mentioned":
			Icon = AtSign;
			break;
		case "aside_reply":
			Icon = MessageSquare;
			break;
		case "browser_approval":
			Icon = ShieldAlert;
			break;
		case "review_feedback":
		case "review_changes_requested":
			Icon = MessageSquareDiff;
			break;
		case "review_completed":
		case "agent_completed":
			Icon = Check;
			break;
		case "ready_to_merge":
			Icon = GitPullRequestArrow;
			break;
		case "agent_failed":
			Icon = CircleAlert;
			break;
		case "pr_opened":
			Icon = GitPullRequest;
			break;
		case "pr_merged":
			Icon = GitMerge;
			break;
		case "pr_closed_unmerged":
			Icon = GitPullRequestClosed;
			break;
		case "automation_run_completed":
		case "automation_run_failed":
		case "automation_run_skipped":
			Icon = CalendarClock;
			break;
	}
	return (
		<span className="bhq-ni-gi" data-tone={tone} aria-hidden="true">
			<Icon className="size-icon-md" />
		</span>
	);
}

function InlineAnswerDock({
	sessionId,
	hostId,
	onAnswered,
	onCancel,
	onOpenSession,
}: {
	sessionId: string;
	hostId: HostId;
	onAnswered: () => void;
	onCancel: () => void;
	onOpenSession: () => void;
}) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const remoteHost = hostId === LOCAL_HOST ? undefined : hostId;
	const conversation = useConversation(sessionId, remoteHost);
	const snap = conversation.snapshot;
	const currentTurn = snap ? activeTurn(snap) : undefined;
	const commands = useConversationCommands(
		sessionId,
		remoteHost,
		false,
		Boolean(currentTurn),
		currentTurn?.id,
	);
	const pending = useMemo(
		() => (snap ? latestPendingInteraction(snap.items ?? [], "user_input", currentTurn, providerLive(snap)) : undefined),
		[currentTurn, snap],
	);
	const parsed = useMemo(() => parseNeedsYouQuestion(pending, snap?.harness), [pending, snap?.harness]);
	const inlineQuestion = parsed.kind === "inline" ? parsed : undefined;
	const [selectedOption, setSelectedOption] = useState(inlineQuestion?.defaultOptionIndex ?? 0);
	const [customText, setCustomText] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		setSelectedOption(inlineQuestion?.defaultOptionIndex ?? 0);
		setCustomText("");
		setError(null);
	}, [inlineQuestion?.defaultOptionIndex, inlineQuestion?.requestId]);

	const handleSubmit = useCallback(
		async (event?: FormEvent) => {
			event?.preventDefault();
			if (!inlineQuestion || submitting) return;
			const content = buildNeedsYouAnswerContent(inlineQuestion, {
				selectedOptionIndex: selectedOption,
				customText,
			});
			if (!content) return;
			setSubmitting(true);
			setError(null);
			try {
				await commands.resolveInput(inlineQuestion.requestId, "accept", content);
				void queryClient.invalidateQueries({ queryKey: workspaceQueryKeyForHost(remoteHost) });
				onAnswered();
			} catch (err) {
				setError(err instanceof Error ? err.message : t("shell.needsYou.questionSendError"));
			} finally {
				setSubmitting(false);
			}
		},
		[commands, customText, inlineQuestion, onAnswered, queryClient, remoteHost, selectedOption, submitting, t],
	);

	return (
		<div
			className="bhq-ni-answer-box"
			data-testid="shell-notification-answer-dock"
			onClick={(event) => event.stopPropagation()}
			onKeyDown={(event) => event.stopPropagation()}
		>
			{conversation.isLoading && !snap ? (
				<p className="bhq-ni-answer-prompt inline-flex items-center gap-2">
					<LoaderCircle className="size-icon-xs animate-spin" aria-hidden="true" />
					<span>{t("shell.needsYou.questionLoading")}</span>
				</p>
			) : inlineQuestion ? (
				<form onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-2">
					<p className="bhq-ni-answer-prompt">
						{inlineQuestion.prompt || t("shell.needsYou.questionDefaultPrompt")}
					</p>
					{inlineQuestion.options.length > 0 ? (
						<div className="bhq-ni-answer-options" role="radiogroup">
							{inlineQuestion.options.map((option, index) => {
								const label =
									inlineQuestion.valueKind === "boolean"
										? option.value === "true"
											? t("shell.needsYou.yes")
											: t("shell.needsYou.no")
										: option.label;
								const checked = customText.trim() === "" && selectedOption === index;
								return (
									<Button
										key={`${option.value}-${index}`}
										type="button"
										size="sm"
										variant="secondary"
										role="radio"
										aria-checked={checked}
										data-active={checked ? "true" : "false"}
										onClick={() => {
											setSelectedOption(index);
											setCustomText("");
										}}
									>
										{label}
									</Button>
								);
							})}
						</div>
					) : null}
					{inlineQuestion.allowOther || inlineQuestion.options.length === 0 ? (
						<Input
							aria-label={t("shell.needsYou.otherAria")}
							placeholder={t("shell.needsYou.otherPlaceholder")}
							value={customText}
							disabled={submitting}
							onChange={(event) => setCustomText(event.target.value)}
						/>
					) : null}
					{error ? <p className="text-caption text-error">{error}</p> : null}
					<div className="flex items-center gap-2">
						<Button
							type="submit"
							size="sm"
							variant="primary"
							disabled={submitting || (customText.trim() === "" && inlineQuestion.options.length === 0)}
						>
							{submitting ? t("shell.needsYou.sendingAnswer") : t("shell.needsYou.sendAnswer")}
						</Button>
						<Button type="button" size="sm" variant="quiet" onClick={onCancel}>
							{t("shell.notifications.cancelAnswer")}
						</Button>
					</div>
				</form>
			) : (
				<div className="flex flex-col gap-2">
					<p className="bhq-ni-answer-prompt">
						{parsed.kind === "open_session" && parsed.reason === "multi_step"
							? t("shell.needsYou.questionMultiStep")
							: t("shell.needsYou.questionOpenToAnswer")}
					</p>
					<div className="flex items-center gap-2">
						<Button type="button" size="sm" variant="primary" onClick={onOpenSession}>
							{t("shell.needsYou.openSession")}
						</Button>
						<Button type="button" size="sm" variant="quiet" onClick={onCancel}>
							{t("shell.notifications.cancelAnswer")}
						</Button>
					</div>
				</div>
			)}
		</div>
	);
}

const ShellNotificationRow = memo(function ShellNotificationRow({
	entry,
	showDivider,
	unread,
	meta,
	sessionReady,
	terminated,
	offerRestore,
	clearing,
	clearDisabled,
	restoring,
	restoreDisabled,
	answering,
	onToggleAnswer,
	onOpenRow,
	onOpenSession,
	onRestore,
	onClear,
}: {
	entry: ShellNotificationEntry;
	showDivider: boolean;
	unread: boolean;
	meta?: ShellNotificationSessionMeta;
	sessionReady: boolean;
	terminated: boolean;
	offerRestore: boolean;
	clearing: boolean;
	clearDisabled: boolean;
	restoring: boolean;
	restoreDisabled: boolean;
	answering: boolean;
	onToggleAnswer: () => void;
	onOpenRow: () => void;
	onOpenSession: () => void;
	onRestore: () => void;
	onClear: () => Promise<boolean>;
}) {
	const { t } = useTranslation();
	const { hostId, label: hostLabel, notification } = entry;
	const rowRef = useRef<HTMLDivElement>(null);
	useSwipeToDismiss(rowRef, onClear, !clearDisabled);

	const sessionId = notification.target.sessionId || notification.sessionId;
	const isPR = isPullRequestNotification(notification);
	const canOpen = (Boolean(sessionId) && sessionReady && (!terminated || !offerRestore)) || isPR;
	const showAnswerButton = notification.type === "needs_input" && Boolean(sessionId) && sessionReady && !terminated;

	const subtitleParts = [
		hostLabel,
		meta?.projectName,
		notification.body || meta?.sessionName,
	].filter((part): part is string => Boolean(part && part.trim().length > 0));
	const subtitle = subtitleParts.join(" · ");

	return (
		<div ref={rowRef} className={showDivider ? "bhq-ni-sep touch-pan-y select-none" : "touch-pan-y select-none"} role="listitem">
			<div
				className="bhq-ni group"
				data-notification-id={notification.id}
				data-notification-kind={isPR ? "pr" : "session"}
				data-unread={unread ? "true" : "false"}
				role={canOpen ? "button" : undefined}
				tabIndex={canOpen ? 0 : undefined}
				title={canOpen ? (isPR ? t("shell.notifications.openPullRequest") : t("notify.openSessionTitle")) : undefined}
				onClick={() => {
					if (canOpen) onOpenRow();
				}}
				onKeyDown={(event) => {
					if (!canOpen || event.target !== event.currentTarget) return;
					if (event.key !== "Enter" && event.key !== " ") return;
					event.preventDefault();
					onOpenRow();
				}}
			>
				<NotificationLeadingGlyph type={notification.type} />
				<div className="bhq-ni-tx">
					<div className="bhq-ni-title">{notification.title}</div>
					{subtitle ? <div className="bhq-ni-sub">{subtitle}</div> : null}

					{showAnswerButton && !answering ? (
						<div className="bhq-ni-act">
							<Button
								type="button"
								size="sm"
								variant="secondary"
								data-bhq-tone="warn"
								data-testid={`shell-notification-answer-${notification.id}`}
								onClick={(event) => {
									event.stopPropagation();
									onToggleAnswer();
								}}
								onKeyDown={(event) => event.stopPropagation()}
							>
								{t("shell.notifications.answer")}
							</Button>
						</div>
					) : null}

					{showAnswerButton && answering && sessionId ? (
						<InlineAnswerDock
							sessionId={sessionId}
							hostId={hostId}
							onAnswered={onToggleAnswer}
							onCancel={onToggleAnswer}
							onOpenSession={onOpenSession}
						/>
					) : null}

					{offerRestore && sessionId ? (
						<div className="bhq-ni-act">
							<Button
								type="button"
								size="sm"
								variant="link"
								disabled={restoreDisabled}
								onClick={(event) => {
									event.stopPropagation();
									onRestore();
								}}
								onKeyDown={(event) => event.stopPropagation()}
							>
								{restoring ? <LoaderCircle className="size-icon-xs animate-spin" aria-hidden="true" /> : null}
								<span>{restoring ? t("shell.restoringSession") : t("notify.restoreArchivedPrompt")}</span>
							</Button>
						</div>
					) : null}
				</div>

				<div className="bhq-ni-right">
					<time className="bhq-ni-age" dateTime={notification.createdAt}>
						{formatTimeCompact(notification.createdAt)}
					</time>
					<Button
						aria-label={t("notify.clearOne", {
							title: hostLabel ? `${hostLabel}: ${notification.title}` : notification.title,
						})}
						type="button"
						size="icon-xs"
						variant="quiet"
						disabled={clearDisabled}
						className={
							clearing
								? "opacity-100"
								: "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100"
						}
						onClick={(event) => {
							event.stopPropagation();
							void onClear();
						}}
						onKeyDown={(event) => event.stopPropagation()}
					>
						{clearing ? (
							<LoaderCircle className="size-icon-xs animate-spin" aria-hidden="true" />
						) : (
							<X className="size-icon-xs" aria-hidden="true" />
						)}
					</Button>
				</div>
			</div>
		</div>
	);
});

export function ShellNotificationsPopoverContent({
	entries,
	highlightedIds,
	unreadCount,
	isLoading,
	isLoadFailed,
	isFetchingNextPage,
	isFetchNextPageError,
	clearingAll,
	clearingNotificationIds,
	restoringSessionId,
	markReadError,
	actionError,
	workspaceError,
	sessionsReady,
	loadedRemoteSessionIds,
	terminatedIds,
	sessionMeta,
	remoteEarlierControls,
	onClearAll,
	onClearOne,
	onOpenSession,
	onOpenPullRequest,
	onRestore,
	onRetryMarkRead,
	onRetryWorkspace,
	onRetryLoad,
	onFetchNextPage,
	onScrollList,
	onClosePanel,
}: ShellNotificationsPopoverContentProps) {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const { count: needsYouCount } = useNeedsYou();
	const [answeringKey, setAnsweringKey] = useState<string | null>(null);
	const isEmpty = entries.length === 0;
	const displayUnread = Math.max(unreadCount, highlightedIds.size);

	const grouped = useMemo(() => {
		const nowMs = Date.now();
		const buckets: Record<DayBucket, ShellNotificationEntry[]> = {
			today: [],
			yesterday: [],
			earlier: [],
		};
		for (const entry of entries) {
			buckets[dayBucketFor(entry.notification.createdAt, nowMs)].push(entry);
		}
		const sections: Array<{ bucket: DayBucket; label: string; items: ShellNotificationEntry[] }> = [];
		if (buckets.today.length > 0) sections.push({ bucket: "today", label: t("shell.notifications.today"), items: buckets.today });
		if (buckets.yesterday.length > 0) sections.push({ bucket: "yesterday", label: t("shell.notifications.yesterday"), items: buckets.yesterday });
		if (buckets.earlier.length > 0) sections.push({ bucket: "earlier", label: t("shell.notifications.earlier"), items: buckets.earlier });
		return sections;
	}, [entries, t]);

	const openNeedsYou = () => {
		onClosePanel();
		void navigate({ to: "/needs-you" });
	};

	return (
		<div className="bhq-np" data-testid="shell-notifications-popover">
			<div className="bhq-nh">
				<h2 className="bhq-nh-title">{t("shell.notifications.title")}</h2>
				{displayUnread > 0 ? (
					<span className="bhq-nh-unread" data-testid="shell-notifications-unread-count">
						{t("shell.notifications.unreadCount", { count: displayUnread })}
					</span>
				) : null}
				<Button
					type="button"
					size="sm"
					variant="quiet"
					className="bhq-nh-clear"
					disabled={isEmpty || isLoading || clearingAll}
					onClick={onClearAll}
				>
					{clearingAll ? <LoaderCircle className="size-icon-xs animate-spin" aria-hidden="true" /> : null}
					{t("notify.clearAll")}
				</Button>
			</div>

			{markReadError ? (
				<div aria-live="polite" className="flex items-center justify-between gap-2 border-b border-border px-4 py-2 text-caption text-error">
					<span>{markReadError}</span>
					<Button type="button" variant="link" onClick={onRetryMarkRead}>
						{t("notify.retry")}
					</Button>
				</div>
			) : null}
			{actionError ? (
				<div className="border-b border-border px-4 py-2 text-caption text-error">{actionError}</div>
			) : null}
			{workspaceError ? (
				<div aria-live="polite" className="flex items-center justify-between gap-2 border-b border-border px-4 py-2 text-caption text-error">
					<span>{t("notify.workspaceLoadFailed")}</span>
					<Button type="button" variant="link" onClick={onRetryWorkspace}>
						{t("notify.retry")}
					</Button>
				</div>
			) : null}
			{isLoadFailed && !isEmpty ? (
				<div aria-live="polite" className="flex items-center justify-between gap-2 border-b border-border px-4 py-2 text-caption text-error">
					<span>{t("notify.loadFailed")}</span>
					<Button type="button" variant="link" onClick={onRetryLoad}>
						{t("notify.retry")}
					</Button>
				</div>
			) : null}

			{isLoadFailed && isEmpty ? (
				<div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
					<CircleAlert className="size-icon-md text-muted-foreground" aria-hidden="true" />
					<p className="text-control text-muted-foreground">{t("notify.loadFailed")}</p>
				</div>
			) : isLoading ? (
				<div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
					<LoaderCircle className="size-icon-md animate-spin text-muted-foreground" aria-hidden="true" />
					<p className="text-control text-muted-foreground">{t("notify.loading")}</p>
				</div>
			) : isEmpty ? (
				<div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
					<CheckCheck className="size-icon-md text-muted-foreground" aria-hidden="true" />
					<p className="text-control text-muted-foreground">{t("notify.emptyAll")}</p>
				</div>
			) : (
				<div
					aria-busy={isFetchingNextPage}
					className="board-scrollbar min-h-0 max-h-notification-max-height overflow-x-hidden overflow-y-auto overscroll-contain"
					onScroll={onScrollList}
					role="list"
				>
					{grouped.map((section) => (
						<div key={section.bucket}>
							<div className="bhq-nd">{section.label}</div>
							{section.items.map((entry, idx) => {
								const { hostId, notification } = entry;
								const key = refKey({ host: hostId, id: notification.id });
								const sessionId = notification.target.sessionId || notification.sessionId;
								const sessionKey = sessionId ? sessionUiKey(sessionId, hostId) : undefined;
								const sessionReady =
									hostId === LOCAL_HOST
										? sessionsReady
										: Boolean(sessionKey && loadedRemoteSessionIds.has(sessionKey));
								const meta = sessionKey ? sessionMeta.get(sessionKey) : undefined;
								const terminated = Boolean(sessionKey) && terminatedIds.has(sessionKey ?? "");
								const offerRestore = sessionReady && terminated && notification.type === "needs_input";
								const isPR = isPullRequestNotification(notification);
								const unread = highlightedIds.has(key) || notification.status === "unread";
								return (
									<ShellNotificationRow
										key={key}
										entry={entry}
										showDivider={idx > 0}
										unread={unread}
										meta={meta}
										sessionReady={sessionReady}
										terminated={terminated}
										offerRestore={offerRestore}
										clearing={clearingNotificationIds.has(key)}
										clearDisabled={clearingNotificationIds.has(key) || clearingAll}
										restoring={restoringSessionId === sessionKey}
										restoreDisabled={restoringSessionId !== undefined}
										answering={answeringKey === key}
										onToggleAnswer={() => setAnsweringKey((current) => (current === key ? null : key))}
										onOpenRow={() =>
											isPR
												? onOpenPullRequest(notification, hostId)
												: onOpenSession(notification, hostId)
										}
										onOpenSession={() => onOpenSession(notification, hostId)}
										onRestore={() => onRestore(notification, hostId)}
										onClear={() => onClearOne(notification, hostId)}
									/>
								);
							})}
						</div>
					))}
					{isFetchNextPageError ? (
						<div aria-live="polite" className="flex items-center justify-center gap-2 border-t border-border px-3 py-3 text-caption text-error">
							<span>{t("notify.earlierLoadFailed")}</span>
							<Button type="button" variant="link" onClick={onFetchNextPage}>
								{t("notify.retry")}
							</Button>
						</div>
					) : isFetchingNextPage ? (
						<div aria-live="polite" className="flex items-center justify-center gap-2 border-t border-border px-3 py-3 text-caption text-muted-foreground">
							<LoaderCircle className="size-icon-sm animate-spin" aria-hidden="true" />
							<span>{t("notify.loadingEarlier")}</span>
						</div>
					) : null}
					{remoteEarlierControls}
				</div>
			)}

			<div className="bhq-nfoot">
				<Pressable
					type="button"
					className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
					data-testid="shell-notifications-needs-you"
					onClick={openNeedsYou}
				>
					<span>
						{needsYouCount > 0
							? t("shell.notifications.openNeedsYouCount", { count: needsYouCount })
							: t("shell.notifications.openNeedsYou")}
					</span>
					<ArrowUpRight className="size-icon-xs" aria-hidden="true" />
				</Pressable>
			</div>
		</div>
	);
}
