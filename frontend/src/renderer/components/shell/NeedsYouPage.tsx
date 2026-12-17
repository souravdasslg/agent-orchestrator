// Fork addition (Shell). Needs you inbox page: one unified queue backed by
// useNeedsYou(), with the active item open for in-place answering, plan
// approval, auto-fix checks toggle, keyboard navigation, and unified menus.

import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
	type FormEvent,
	type KeyboardEvent as ReactKeyboardEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
	ArrowUpRight,
	CircleAlert,
	CircleCheck,
	CircleX,
	Ellipsis,
	GitBranch,
	GitPullRequest,
	Loader2,
} from "@/components/app-icons";
import { effectiveShortcutBindings, shortcutBindingKeys } from "../../../shared/shortcuts";
import { useCloudCp } from "../../hooks/useCloudCp";
import { useConversation, useConversationCommands } from "../../hooks/useConversation";
import {
	crewQueryRoot,
	useApproveCrewPlan,
	useArchiveCrewJob,
	usePostToCrewRoom,
	useRenameCrewJob,
} from "../../hooks/useCrew";
import { useWorkspaceQuery, workspaceQueryKeyForHost } from "../../hooks/useWorkspaceQuery";
import { apiErrorException } from "../../lib/api-error-exception";
import { hasTrustedApiBaseUrl } from "../../lib/api-client";
import { mentionText } from "../../lib/cloud-mentions";
import { useCrewClient } from "../../lib/crew/crew-client";
import { crewAvailable } from "../../lib/crew/crew-scope";
import { formatTimeTerse, useClockNowMs } from "../../lib/format-time";
import { clientForSessionHost } from "../../lib/host-clients";
import { LOCAL_HOST, sessionUiKey } from "../../lib/hosts";
import { sessionNavigateTarget } from "../../lib/navigate-to-session";
import { isMacPlatform } from "../../lib/platform";
import { usesPreviewWorkspaceData } from "../../lib/preview-mode";
import { recordManualWorkerOpen } from "../../lib/session-management-telemetry";
import type { NeedsYouItem } from "../../lib/shell/needs-you";
import {
	buildNeedsYouAnswerContent,
	parseNeedsYouQuestion,
	resolveActiveNeedsYouIndex,
	type ParsedNeedsYouQuestion,
} from "../../lib/shell/needs-you-question";
import {
	isEditableElement,
	isOverlayLayerOpen,
	navigateBackOrHome,
	usePageEscape,
	type PageEscapeRouter,
} from "../../lib/shell/page-escape";
import { writeLastProjectTab } from "../../lib/shell/project-tabs";
import { useNeedsYouForWorkspaces } from "../../lib/shell/use-needs-you";
import { useKeybindingsStore } from "../../stores/keybindings-store";
import { useUiStore } from "../../stores/ui-store";
import { activeTurn } from "../../types/conversation";
import type { CrewJob, CrewMember } from "../../types/crew";
import {
	primaryPR,
	sessionIsActive,
	type WorkspaceSession,
	type WorkspaceSummary,
} from "../../types/workspace";
import { AgentAvatar } from "../AgentAvatar";
import { latestPendingInteraction, providerLive } from "../chat/ChatWorkspace";
import { ConfirmDialog } from "../ConfirmDialog";
import { CrewFaceStack } from "../crew/CrewFace";
import { BridgeHorizon } from "../fork/BridgeHorizon";
import { BridgePanel } from "../fork/BridgePanel";
import { Button } from "../ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "../ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Input } from "../ui/input";
import { Pressable } from "../ui/pressable";
import {
	CrewSessionMenuItems,
	ForkSessionMenuItems,
	ForkSessionRenameDialog,
	SessionArchiveConfirmHost,
	SHELL_MENU_WIDTH_CLASS,
	ShellDropdownMenuScope,
	useConfirmedSessionArchive,
} from "./menus";
import "./needs-you-page.css";

const EMPTY_WORKSPACES: WorkspaceSummary[] = [];
const MAX_STEP_TICKS = 10;
const INTERACTIVE_TARGET_SELECTOR = 'button, a[href], [role="button"], [role="radio"], [role="menuitem"], [role="option"]';

function useNeedsYouShortcutLabel(): string {
	const overrides = useKeybindingsStore((state) => state.overrides);
	return useMemo(() => {
		const isMac = isMacPlatform();
		const binding = effectiveShortcutBindings("go-needs-you", isMac, overrides)[0];
		return binding ? shortcutBindingKeys(binding, isMac).join(isMac ? "" : "+") : isMac ? "⌘⇧J" : "Ctrl+Shift+J";
	}, [overrides]);
}

function updateSessionAutoInjectCI(
	workspaces: WorkspaceSummary[] | undefined,
	sessionId: string,
	autoInjectCI: boolean,
): WorkspaceSummary[] | undefined {
	return workspaces?.map((workspace) => ({
		...workspace,
		sessions: workspace.sessions.map((candidate) =>
			candidate.id === sessionId ? { ...candidate, autoInjectCI } : candidate,
		),
	}));
}

function useFixChecksMutation() {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const { client: cloudClient } = useCloudCp();
	const showGlobalToast = useUiStore((state) => state.showGlobalToast);
	const [pendingSessionId, setPendingSessionId] = useState<string | null>(null);

	const mutation = useMutation({
		mutationFn: async ({ session, hostId }: { session: WorkspaceSession; hostId?: string }) => {
			if (usesPreviewWorkspaceData && !hasTrustedApiBaseUrl()) return { offlinePreview: true };
			if (session.cloud) {
				await cloudClient.setSessionAutoInjectCI(session.cloud.orgId, session.id, true);
				return { offlinePreview: false };
			}
			const { error, response } = await clientForSessionHost(hostId).PATCH(
				"/api/v1/sessions/{sessionId}/auto-inject-ci",
				{
					params: { path: { sessionId: session.id } },
					body: { autoInjectCI: true },
				},
			);
			if (error) throw apiErrorException(error, t("inspector.ci.autoInjectError", { status: response.status }));
			return { offlinePreview: false };
		},
		onMutate: async ({ session, hostId }) => {
			setPendingSessionId(session.id);
			const workspaceKey = workspaceQueryKeyForHost(hostId);
			await queryClient.cancelQueries({ queryKey: workspaceKey });
			const previous = queryClient.getQueryData<WorkspaceSummary[]>(workspaceKey);
			queryClient.setQueryData<WorkspaceSummary[]>(workspaceKey, (current) =>
				updateSessionAutoInjectCI(current, session.id, true),
			);
			return { previous, workspaceKey };
		},
		onError: (error, { session }, context) => {
			if (context?.previous) queryClient.setQueryData(context.workspaceKey, context.previous);
			showGlobalToast(
				t("shell.needsYou.fixChecks"),
				error instanceof Error ? error.message : t("inspector.ci.autoInjectError", { status: session.id }),
				"error",
			);
		},
		onSettled: (data, _error, _variables, context) => {
			setPendingSessionId(null);
			if (data?.offlinePreview || !context) return;
			void queryClient.invalidateQueries({ queryKey: context.workspaceKey });
		},
	});

	return {
		pendingSessionId,
		fixChecks: (session: WorkspaceSession, hostId?: string) => mutation.mutate({ session, hostId }),
	};
}

function sessionLookupKey(sessionId: string, hostId?: string): string {
	return `${hostId ?? ""}:${sessionId}`;
}

function crewJobLookupKey(projectId: string, jobId: string): string {
	return `${projectId}:${jobId}`;
}

function PlanStepTicks({ count }: { count: number }) {
	const { t } = useTranslation();
	if (count <= 0) return null;
	const ticks = Math.min(count, MAX_STEP_TICKS);
	return (
		<span className="bhq-ny-psteps-wrap" data-testid="needs-you-plan-steps">
			<span className="bhq-ny-psteps" aria-hidden="true">
				{Array.from({ length: ticks }, (_, index) => (
					<i key={index} />
				))}
			</span>
			<span className="bhq-ny-pst">{t("shell.needsYou.planSteps", { count })}</span>
		</span>
	);
}

function ItemLeadingMark({
	item,
	faceMembers,
	big = false,
}: {
	item: NeedsYouItem;
	faceMembers: readonly CrewMember[];
	big?: boolean;
}) {
	if (item.reasonKey === "planWaiting" && faceMembers.length > 0) {
		return (
			<CrewFaceStack
				members={faceMembers}
				max={3}
				ringClassName="ring-[var(--bhq-panel-solid,var(--card))]"
			/>
		);
	}
	if (item.reasonKey === "askedQuestion" || item.reasonKey === "planWaiting") {
		return (
			<span className={big ? "bhq-ny-q bhq-ny-q--big" : "bhq-ny-q"} aria-hidden="true">
				?
			</span>
		);
	}
	if (item.reasonKey === "ciFailing") {
		return (
			<span className="bhq-ny-ib bhq-ny-ib--hot" aria-hidden="true">
				<CircleX className="size-icon-lg" />
			</span>
		);
	}
	if (item.reasonKey === "mergeConflicts") {
		return (
			<span className="bhq-ny-ib bhq-ny-ib--hot" aria-hidden="true">
				<CircleAlert className="size-icon-lg" />
			</span>
		);
	}
	return (
		<span className="bhq-ny-ib bhq-ny-ib--muted" aria-hidden="true">
			<GitPullRequest className="size-icon-lg" />
		</span>
	);
}

function ItemSubtitle({
	item,
	prNumber,
}: {
	item: NeedsYouItem;
	prNumber?: number;
}) {
	const { t } = useTranslation();
	if (item.reasonKey === "planWaiting") {
		return (
			<div className="bhq-ny-item-sub">
				<span>{`${item.projectName} ·`}</span>
				<span className="bhq-ny-q" aria-hidden="true">?</span>
				<span className="bhq-ny-warn-text">{t("shell.needsYou.reasonPlanWaiting")}</span>
			</div>
		);
	}
	const reason =
		item.reasonKey === "askedQuestion"
			? t("shell.needsYou.reasonAskedQuestion")
			: item.reasonKey === "ciFailing"
				? t("shell.needsYou.reasonCiFailing")
				: item.reasonKey === "mergeConflicts"
					? t("shell.needsYou.reasonMergeConflicts")
					: t("shell.needsYou.reasonNeedsReview");
	const parts = [item.projectName];
	if (prNumber !== undefined) parts.push(`#${prNumber}`);
	parts.push(reason);
	return <div className="bhq-ny-item-sub">{parts.join(" · ")}</div>;
}

function OpenQuestionBody({
	item,
	session,
	job,
	members,
	onOpenSession,
}: {
	item: NeedsYouItem;
	session?: WorkspaceSession;
	job?: CrewJob;
	members: readonly CrewMember[];
	onOpenSession: () => void;
}) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const seat = useMemo(() => {
		if (!job) return undefined;
		const memberId = item.memberIds?.[0];
		return memberId ? job.seats.find((candidate) => candidate.memberId === memberId) : undefined;
	}, [item.memberIds, job]);
	const seatMember = useMemo(
		() => (seat ? members.find((candidate) => candidate.id === seat.memberId) : undefined),
		[members, seat],
	);
	const targetSessionId = session?.id ?? item.sessionId ?? seat?.sessionId;
	const conversation = useConversation(targetSessionId, item.hostId);
	const snap = conversation.snapshot;
	const currentTurn = snap ? activeTurn(snap) : undefined;
	const commands = useConversationCommands(
		targetSessionId,
		item.hostId,
		session ? !sessionIsActive(session) : false,
		Boolean(currentTurn),
		currentTurn?.id,
	);
	const postToRoom = usePostToCrewRoom(job?.id ?? "");

	const pending = useMemo(
		() => (snap ? latestPendingInteraction(snap.items ?? [], "user_input", currentTurn, providerLive(snap)) : undefined),
		[currentTurn, snap],
	);
	const parsed: ParsedNeedsYouQuestion = useMemo(
		() => parseNeedsYouQuestion(pending, session?.provider ?? snap?.harness),
		[pending, session?.provider, snap?.harness],
	);

	const questionKey = parsed.kind === "inline" ? parsed.requestId : item.id;
	const defaultOption = parsed.kind === "inline" ? parsed.defaultOptionIndex : 0;
	const [selectedOption, setSelectedOption] = useState(defaultOption);
	const [customText, setCustomText] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const otherInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		setSelectedOption(defaultOption);
		setCustomText("");
		setError(null);
	}, [questionKey, defaultOption]);

	const inlineQuestion = parsed.kind === "inline" ? parsed : undefined;
	const canRoomReply = Boolean(job && seatMember && !inlineQuestion && !conversation.isLoading);

	// 1-9 select numbered choices; 0 jumps to the Other text input.
	useEffect(() => {
		if (!inlineQuestion && !canRoomReply) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
			if (isOverlayLayerOpen() || isEditableElement(event.target)) return;
			if (event.key === "0") {
				if ((inlineQuestion && inlineQuestion.allowOther) || canRoomReply) {
					event.preventDefault();
					otherInputRef.current?.focus();
				}
				return;
			}
			if (inlineQuestion && /^[1-9]$/.test(event.key)) {
				const idx = Number(event.key) - 1;
				if (idx < inlineQuestion.options.length) {
					event.preventDefault();
					setSelectedOption(idx);
					setCustomText("");
					setError(null);
				}
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [canRoomReply, inlineQuestion]);

	const refreshAfterResolution = useCallback(() => {
		void queryClient.invalidateQueries({ queryKey: workspaceQueryKeyForHost(item.hostId) });
		if (job) {
			void queryClient.invalidateQueries({ queryKey: [...crewQueryRoot, "jobs"] });
		}
	}, [item.hostId, job, queryClient]);

	const resolveInline = useCallback(
		async (action: "accept" | "decline") => {
			if (!inlineQuestion || submitting) return;
			const content =
				action === "accept"
					? buildNeedsYouAnswerContent(inlineQuestion, {
							selectedOptionIndex: selectedOption,
							customText,
						})
					: undefined;
			if (action === "accept" && !content) return;
			setSubmitting(true);
			setError(null);
			try {
				await commands.resolveInput(inlineQuestion.requestId, action, content ?? undefined);
				setCustomText("");
				refreshAfterResolution();
			} catch (reason) {
				setError(reason instanceof Error ? reason.message : t("shell.needsYou.questionSendError"));
			} finally {
				setSubmitting(false);
			}
		},
		[commands, customText, inlineQuestion, refreshAfterResolution, selectedOption, submitting, t],
	);

	const submitRoomReply = useCallback(
		async (event: FormEvent) => {
			event.preventDefault();
			const trimmed = customText.trim();
			if (!job || !seatMember || !trimmed || postToRoom.isPending) return;
			setError(null);
			try {
				await postToRoom.mutateAsync({
					text: `${mentionText(seatMember)} ${trimmed}`,
					mentions: [seatMember.id],
				});
				setCustomText("");
				refreshAfterResolution();
			} catch (reason) {
				setError(reason instanceof Error ? reason.message : t("shell.needsYou.questionSendError"));
			}
		},
		[customText, job, postToRoom, refreshAfterResolution, seatMember, t],
	);

	const branch = session?.branch && !session.branchNaming ? session.branch : job?.branch;
	const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			event.currentTarget.blur();
		}
	};

	if (conversation.isLoading && !snap) {
		return (
			<div className="bhq-ny-ask" data-testid="needs-you-question-loading">
				<p className="bhq-ny-detail-note inline-flex items-center gap-2">
					<Loader2 className="size-icon-sm animate-spin motion-reduce:animate-none" aria-hidden="true" />
					<span>{t("shell.needsYou.questionLoading")}</span>
				</p>
			</div>
		);
	}

	if (inlineQuestion) {
		const options = inlineQuestion.options.map((option) => {
			if (inlineQuestion.valueKind !== "boolean") return option;
			return {
				...option,
				label: option.value === "true" ? t("shell.needsYou.yes") : t("shell.needsYou.no"),
			};
		});
		const hasCustom = customText.trim().length > 0;
		const canSubmit = !submitting && (hasCustom || options.length > 0);
		return (
			<form
				className="bhq-ny-ask"
				data-testid="needs-you-inline-question"
				onSubmit={(event) => {
					event.preventDefault();
					void resolveInline("accept");
				}}
			>
				<p className="bhq-ny-qq" data-testid="needs-you-question-prompt">
					{inlineQuestion.prompt || t("shell.needsYou.questionDefaultPrompt")}
				</p>
				{branch ? (
					<div className="bhq-ny-ctx" data-testid="needs-you-question-branch">
						<GitBranch className="size-icon-xs shrink-0" aria-hidden="true" />
						<span className="truncate">{branch}</span>
					</div>
				) : null}

				{options.length > 0 ? (
					<div
						className="bhq-ny-opts"
						role="radiogroup"
						aria-label={inlineQuestion.prompt || item.title}
					>
						{options.map((option, index) => {
							const isSelected = !hasCustom && selectedOption === index;
							return (
								<button
									key={option.value}
									type="button"
									role="radio"
									aria-checked={isSelected}
									disabled={submitting}
									data-selected={isSelected ? "true" : "false"}
									data-testid={`needs-you-option-${index + 1}`}
									className="bhq-ny-op"
									onClick={() => {
										setSelectedOption(index);
										setCustomText("");
										setError(null);
									}}
								>
									<kbd className="bhq-ny-k">{index < 9 ? index + 1 : ""}</kbd>
									<span className="bhq-ny-op-label">{option.label}</span>
									{option.description ? (
										<span className="bhq-ny-op-desc">{option.description}</span>
									) : null}
								</button>
							);
						})}
					</div>
				) : null}

				<div className="bhq-ny-reply">
					{inlineQuestion.allowOther ? (
						<div className="bhq-ny-other">
							<kbd className="bhq-ny-k" aria-hidden="true">0</kbd>
							<input
								ref={otherInputRef}
								type={inlineQuestion.valueKind === "number" || inlineQuestion.valueKind === "integer" ? "number" : "text"}
								value={customText}
								disabled={submitting}
								aria-label={t("shell.needsYou.otherAria")}
								placeholder={t("shell.needsYou.otherPlaceholder")}
								data-testid="needs-you-other-input"
								className="bhq-ny-other-input"
								onChange={(event) => {
									setCustomText(event.target.value);
									setError(null);
								}}
								onKeyDown={handleInputKeyDown}
							/>
						</div>
					) : (
						<div className="flex-1" />
					)}

					<Button
						type="button"
						variant="quiet"
						disabled={submitting}
						data-testid="needs-you-skip"
						onClick={() => void resolveInline("decline")}
					>
						{t("shell.needsYou.skip")}
					</Button>
					<Button
						type="submit"
						variant="primary"
						disabled={!canSubmit}
						data-testid="needs-you-send-answer"
					>
						{submitting ? t("shell.needsYou.sendingAnswer") : t("shell.needsYou.sendAnswer")}
					</Button>
				</div>

				{error ? (
					<p role="alert" className="bhq-ny-error" data-testid="needs-you-question-error">
						{error}
					</p>
				) : null}
			</form>
		);
	}

	if (parsed.kind === "open_session") {
		return (
			<div className="bhq-ny-ask" data-testid="needs-you-question-fallback">
				{parsed.prompt ? <p className="bhq-ny-qq">{parsed.prompt}</p> : null}
				{branch ? (
					<div className="bhq-ny-ctx">
						<GitBranch className="size-icon-xs shrink-0" aria-hidden="true" />
						<span className="truncate">{branch}</span>
					</div>
				) : null}
				<p className="bhq-ny-detail-note mt-2">
					{parsed.reason === "multi_step"
						? t("shell.needsYou.questionMultiStep")
						: t("shell.needsYou.questionOpenToAnswer")}
				</p>
				<div className="bhq-ny-actions-row">
					<Button type="button" variant="primary" data-testid="needs-you-fallback-open" onClick={onOpenSession}>
						{t("shell.needsYou.openSession")}
					</Button>
				</div>
			</div>
		);
	}

	if (canRoomReply) {
		return (
			<form className="bhq-ny-ask" data-testid="needs-you-crew-question" onSubmit={(event) => void submitRoomReply(event)}>
				<p className="bhq-ny-qq">{seat?.doing || t("shell.needsYou.questionDefaultPrompt")}</p>
				{branch ? (
					<div className="bhq-ny-ctx">
						<GitBranch className="size-icon-xs shrink-0" aria-hidden="true" />
						<span className="truncate">{branch}</span>
					</div>
				) : null}
				<div className="bhq-ny-reply">
					<div className="bhq-ny-other">
						<kbd className="bhq-ny-k" aria-hidden="true">0</kbd>
						<input
							ref={otherInputRef}
							type="text"
							value={customText}
							disabled={postToRoom.isPending}
							aria-label={t("shell.needsYou.otherAria")}
							placeholder={t("shell.needsYou.otherPlaceholder")}
							data-testid="needs-you-other-input"
							className="bhq-ny-other-input"
							onChange={(event) => {
								setCustomText(event.target.value);
								setError(null);
							}}
							onKeyDown={handleInputKeyDown}
						/>
					</div>
					<Button
						type="submit"
						variant="primary"
						disabled={postToRoom.isPending || !customText.trim()}
						data-testid="needs-you-send-answer"
					>
						{postToRoom.isPending ? t("shell.needsYou.sendingAnswer") : t("shell.needsYou.sendAnswer")}
					</Button>
				</div>
				{error ? (
					<p role="alert" className="bhq-ny-error">
						{error}
					</p>
				) : null}
			</form>
		);
	}

	return (
		<div className="bhq-ny-ask" data-testid="needs-you-question-fallback">
			{branch ? (
				<div className="bhq-ny-ctx">
					<GitBranch className="size-icon-xs shrink-0" aria-hidden="true" />
					<span className="truncate">{branch}</span>
				</div>
			) : null}
			<p className="bhq-ny-detail-note mt-2">{t("shell.needsYou.questionOpenToAnswer")}</p>
			<div className="bhq-ny-actions-row">
				<Button type="button" variant="primary" data-testid="needs-you-fallback-open" onClick={onOpenSession}>
					{t("shell.needsYou.openSession")}
				</Button>
			</div>
		</div>
	);
}

function OpenPlanBody({
	job,
	onReviewPlan,
}: {
	job?: CrewJob;
	onReviewPlan: () => void;
}) {
	const { t } = useTranslation();
	const approvePlan = useApproveCrewPlan();
	const [error, setError] = useState<string | null>(null);
	const steps = job?.plan?.steps ?? [];

	const handleApprove = async () => {
		if (!job || approvePlan.isPending) return;
		setError(null);
		try {
			await approvePlan.mutateAsync(job.id);
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : t("shell.needsYou.planApproveError"));
		}
	};

	return (
		<div className="bhq-ny-ask" data-testid="needs-you-open-plan">
			{job?.plan?.summary ? <p className="bhq-ny-qq">{job.plan.summary}</p> : null}
			{job?.branch ? (
				<div className="bhq-ny-ctx">
					<GitBranch className="size-icon-xs shrink-0" aria-hidden="true" />
					<span className="truncate">{job.branch}</span>
				</div>
			) : null}
			{steps.length > 0 ? (
				<ol className="bhq-ny-plan-steps-list">
					{steps.map((step, index) => (
						<li key={index} className="bhq-ny-plan-step">
							<span className="bhq-ny-plan-step-idx">{index + 1}</span>
							<span>{step}</span>
						</li>
					))}
				</ol>
			) : null}
			<div className="bhq-ny-actions-row">
				{steps.length > 0 ? <div className="mr-auto"><PlanStepTicks count={steps.length} /></div> : null}
				<Button type="button" variant="secondary" data-testid="needs-you-review-plan" onClick={onReviewPlan}>
					{t("shell.needsYou.reviewPlan")}
				</Button>
				{job ? (
					<Button
						type="button"
						variant="primary"
						disabled={approvePlan.isPending}
						data-testid="needs-you-approve-plan"
						onClick={() => void handleApprove()}
					>
						{approvePlan.isPending ? t("shell.needsYou.approvingPlan") : t("shell.needsYou.approvePlan")}
					</Button>
				) : null}
			</div>
			{error ? (
				<p role="alert" className="bhq-ny-error">
					{error}
				</p>
			) : null}
		</div>
	);
}

function ItemMenuWrapper({
	item,
	session,
	job,
	onOpen,
	onOpenCrewTab,
	onRenameSession,
	onArchiveSession,
	onRenameJob,
	onArchiveJob,
	children,
}: {
	item: NeedsYouItem;
	session?: WorkspaceSession;
	job?: CrewJob;
	onOpen: () => void;
	onOpenCrewTab: () => void;
	onRenameSession: (session: WorkspaceSession) => void;
	onArchiveSession: (session: WorkspaceSession) => void;
	onRenameJob: (job: CrewJob) => void;
	onArchiveJob: (job: CrewJob) => void;
	children: (menuTrigger: ReactNode) => ReactNode;
}) {
	const { t } = useTranslation();
	const isCrewItem = Boolean(job && (item.action === "review_plan" || !session));
	const isJobFinished = Boolean(job && (job.phase === "done" || job.phase === "cancelled"));

	const menuItems = isCrewItem && job ? (
		<CrewSessionMenuItems
			isFinished={isJobFinished}
			onOpenSession={onOpen}
			onOpenCrewTab={onOpenCrewTab}
			onRename={() => onRenameJob(job)}
			onArchive={isJobFinished ? () => onArchiveJob(job) : undefined}
		/>
	) : session ? (
		<ForkSessionMenuItems
			session={session}
			onOpen={onOpen}
			onRename={session.cloud?.shared ? undefined : () => onRenameSession(session)}
			onArchive={session.isTerminated !== true && !session.cloud?.shared ? () => onArchiveSession(session) : undefined}
		/>
	) : null;

	if (!menuItems) return <>{children(null)}</>;

	const trigger = (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					type="button"
					variant="quiet"
					size="icon-sm"
					aria-label={t("shell.needsYou.itemActions", { title: item.title })}
					data-testid={`needs-you-menu-trigger-${item.id}`}
					onClick={(event) => event.stopPropagation()}
				>
					<Ellipsis className="size-icon-sm" aria-hidden="true" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" side="bottom" className={SHELL_MENU_WIDTH_CLASS}>
				<ShellDropdownMenuScope>{menuItems}</ShellDropdownMenuScope>
			</DropdownMenuContent>
		</DropdownMenu>
	);

	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<div>{children(trigger)}</div>
			</ContextMenuTrigger>
			<ContextMenuContent className={SHELL_MENU_WIDTH_CLASS}>{menuItems}</ContextMenuContent>
		</ContextMenu>
	);
}

export function NeedsYouPage() {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const router = useRouter({ warn: false });
	const workspaceQuery = useWorkspaceQuery();
	const workspaces = workspaceQuery.data ?? EMPTY_WORKSPACES;
	const { items, count, crewJobsByProject } = useNeedsYouForWorkspaces(workspaces);
	const crewClient = useCrewClient();
	const shortcutLabel = useNeedsYouShortcutLabel();
	const nowMs = useClockNowMs(count > 0, 60_000);
	const { pendingSessionId: fixingSessionId, fixChecks } = useFixChecksMutation();
	const archive = useConfirmedSessionArchive();
	const renameCrewJob = useRenameCrewJob();
	const archiveCrewJob = useArchiveCrewJob();

	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [fallbackIndex, setFallbackIndex] = useState(0);
	const [renameSession, setRenameSession] = useState<WorkspaceSession | null>(null);
	const [renameJob, setRenameJob] = useState<CrewJob | null>(null);
	const [draftJobTitle, setDraftJobTitle] = useState("");
	const renameJobInputRef = useRef<HTMLInputElement>(null);
	const cardRefs = useRef(new Map<string, HTMLElement>());

	usePageEscape();

	const activeIndex = useMemo(
		() => resolveActiveNeedsYouIndex(items, selectedId, fallbackIndex),
		[fallbackIndex, items, selectedId],
	);
	const activeItem = activeIndex >= 0 ? items[activeIndex] : undefined;

	useEffect(() => {
		if (!renameJob) return;
		setDraftJobTitle(renameJob.title);
		const frame = requestAnimationFrame(() => renameJobInputRef.current?.select());
		return () => cancelAnimationFrame(frame);
	}, [renameJob]);

	const crewProjectIdsKey = useMemo(() => {
		const ids = new Set<string>();
		for (const item of items) {
			if (item.jobId || (item.memberIds && item.memberIds.length > 0)) {
				const workspace = workspaces.find((w) => w.id === item.projectId);
				if (workspace && crewAvailable(workspace)) ids.add(item.projectId);
			}
		}
		return [...ids].sort().join("\0");
	}, [items, workspaces]);

	const crewProjectIds = useMemo(
		() => (crewProjectIdsKey ? crewProjectIdsKey.split("\0") : []),
		[crewProjectIdsKey],
	);

	const crewMemberQueries = useQueries({
		queries: crewProjectIds.map((projectId) => ({
			queryKey: [...crewQueryRoot, "members", projectId] as const,
			queryFn: () => crewClient.listMembers(projectId),
			staleTime: 30_000,
		})),
	});

	const crewMembersByProject = useMemo(() => {
		const map: Record<string, readonly CrewMember[]> = {};
		crewProjectIds.forEach((projectId, index) => {
			const data = crewMemberQueries[index]?.data;
			if (data) map[projectId] = data;
		});
		return map;
	}, [crewMemberQueries, crewProjectIds]);

	const sessionsByKey = useMemo(() => {
		const map = new Map<string, WorkspaceSession>();
		for (const workspace of workspaces) {
			for (const session of workspace.sessions ?? []) {
				const hostId = session.hostId ?? workspace.hostId;
				map.set(sessionLookupKey(session.id, hostId), session);
			}
		}
		return map;
	}, [workspaces]);

	const crewJobsByKey = useMemo(() => {
		const map = new Map<string, CrewJob>();
		for (const [projectId, jobs] of Object.entries(crewJobsByProject)) {
			for (const job of jobs) {
				map.set(crewJobLookupKey(projectId, job.id), job);
			}
		}
		return map;
	}, [crewJobsByProject]);

	const selectItemAt = useCallback(
		(nextIndex: number) => {
			const clamped = Math.max(0, Math.min(nextIndex, items.length - 1));
			const target = items[clamped];
			if (!target) return;
			setSelectedId(target.id);
			setFallbackIndex(clamped);
			cardRefs.current.get(target.id)?.scrollIntoView?.({ block: "nearest" });
		},
		[items],
	);

	const openItem = useCallback(
		(item: NeedsYouItem) => {
			if (item.jobId && (item.action === "review_plan" || !item.sessionId)) {
				const member = item.group === "input" && item.memberIds?.length === 1 ? item.memberIds[0] : undefined;
				void navigate({
					to: "/projects/$projectId/crew",
					params: { projectId: item.projectId },
					search: member ? { job: item.jobId, member } : { job: item.jobId },
				});
				return;
			}
			if (item.sessionId) {
				const session = sessionsByKey.get(sessionLookupKey(item.sessionId, item.hostId));
				if (session?.kind === "worker") {
					recordManualWorkerOpen(sessionUiKey(item.sessionId, item.hostId));
				}
				void navigate(sessionNavigateTarget(item.projectId, item.sessionId, item.hostId ?? LOCAL_HOST));
			}
		},
		[navigate, sessionsByKey],
	);

	const openCrewTab = useCallback(
		(projectId: string) => {
			writeLastProjectTab(projectId, "crew");
			void navigate({ to: "/projects/$projectId/crew/manage", params: { projectId } });
		},
		[navigate],
	);

	// ArrowUp/ArrowDown move the open item; Enter opens the active item's session.
	useEffect(() => {
		if (items.length === 0) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
			if (isOverlayLayerOpen() || isEditableElement(event.target)) return;

			if (event.key === "ArrowDown") {
				event.preventDefault();
				selectItemAt(activeIndex + 1);
				return;
			}
			if (event.key === "ArrowUp") {
				event.preventDefault();
				selectItemAt(activeIndex - 1);
				return;
			}
			if (event.key === "Enter" && activeItem) {
				if (event.target instanceof Element && event.target.closest(INTERACTIVE_TARGET_SELECTOR)) return;
				event.preventDefault();
				openItem(activeItem);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [activeIndex, activeItem, items.length, openItem, selectItemAt]);

	const handleBack = () => {
		if (router) navigateBackOrHome(router as unknown as PageEscapeRouter);
		else void navigate({ to: "/" });
	};

	const commitCrewRename = () => {
		const target = renameJob;
		const trimmed = draftJobTitle.trim();
		setRenameJob(null);
		if (!target || !trimmed || trimmed === target.title) return;
		renameCrewJob.mutate({ jobId: target.id, title: trimmed });
	};

	const isLoading = workspaceQuery.isLoading && workspaces.length === 0;

	return (
		<main className="bhq-ny-page" data-testid="shell-needs-you" data-needs-you-count={count}>
			<BridgeHorizon />
			<div className="bhq-ny-scroll">
				<div className="bhq-ny-col">
					<header className="bhq-ny-hd">
						<div>
							<h1 className="bhq-ny-title">{t("shell.needsYou.title")}</h1>
							<p className="bhq-ny-rd" data-bhq-readout="" data-testid="needs-you-readout">
								<span>
									{isLoading
										? t("shell.needsYou.loading")
										: count === 0
											? t("shell.needsYou.allClear")
											: t("shell.needsYou.count", { count })}
								</span>
								<span aria-hidden="true">·</span>
								<kbd className="bhq-ny-k">{shortcutLabel}</kbd>
							</p>
						</div>

						<div className="bhq-ny-hints" aria-hidden="true">
							{count > 0 ? (
								<>
									<span className="bhq-ny-hint">
										<kbd className="bhq-ny-k">↑</kbd>
										<kbd className="bhq-ny-k">↓</kbd>
										<span>{t("shell.needsYou.hintMove")}</span>
									</span>
									<span className="bhq-ny-hint">
										<kbd className="bhq-ny-k">↵</kbd>
										<span>{t("shell.needsYou.hintOpenSession")}</span>
									</span>
								</>
							) : null}
							<span className="bhq-ny-hint">
								<kbd className="bhq-ny-k">esc</kbd>
								<span>{t("shell.needsYou.hintBack")}</span>
							</span>
						</div>
					</header>

					{isLoading ? (
						<BridgePanel tone="default" faceClassName="bhq-ny-empty-in" data-testid="needs-you-loading">
							<Loader2 className="size-icon-md animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden="true" />
							<p className="bhq-ny-empty-title">{t("shell.needsYou.loading")}</p>
						</BridgePanel>
					) : count === 0 ? (
						<BridgePanel tone="default" faceClassName="bhq-ny-empty-in" data-testid="needs-you-empty">
							<span className="bhq-ny-ib bhq-ny-ib--ok" aria-hidden="true">
								<CircleCheck className="size-icon-lg" />
							</span>
							<p className="bhq-ny-empty-title">{t("shell.needsYou.allClear")}</p>
							<div className="ml-auto">
								<Button type="button" variant="quiet" size="sm" onClick={handleBack}>
									{t("shell.needsYou.back")}
								</Button>
							</div>
						</BridgePanel>
					) : (
						<section
							aria-label={t("shell.needsYou.listAria")}
							className="bhq-ny-list"
							data-testid="needs-you-list"
						>
							{items.map((item, index) => {
								const isOpen = index === activeIndex;
								const session = item.sessionId
									? sessionsByKey.get(sessionLookupKey(item.sessionId, item.hostId))
									: undefined;
								const job = item.jobId
									? crewJobsByKey.get(crewJobLookupKey(item.projectId, item.jobId))
									: undefined;
								const projectMembers = crewMembersByProject[item.projectId] ?? [];
								const faceMembers = (item.memberIds ?? [])
									.map((memberId) => projectMembers.find((member) => member.id === memberId))
									.filter((member): member is CrewMember => Boolean(member));
								const pr = session ? primaryPR(session) : undefined;
								const prNumber = pr?.number ?? job?.prNumber;
								const age = item.timestamp ? formatTimeTerse(item.timestamp, nowMs) : "";
								const stepCount = job?.plan?.steps.length ?? 0;
								const isFixing = Boolean(session && fixingSessionId === session.id);

								return (
									<ItemMenuWrapper
										key={item.id}
										item={item}
										session={session}
										job={job}
										onOpen={() => openItem(item)}
										onOpenCrewTab={() => openCrewTab(item.projectId)}
										onRenameSession={setRenameSession}
										onArchiveSession={archive.requestArchive}
										onRenameJob={setRenameJob}
										onArchiveJob={(targetJob) =>
											archiveCrewJob.mutate({ jobId: targetJob.id, archived: true })
										}
									>
										{(menuTrigger) =>
											isOpen ? (
												<article
													ref={(node) => {
														if (node) cardRefs.current.set(item.id, node);
														else cardRefs.current.delete(item.id);
													}}
													data-needs-you-item={item.id}
													data-needs-you-reason={item.reasonKey}
													data-open="true"
													data-testid="needs-you-open-card"
												>
													<BridgePanel tone="amber" faceClassName="bhq-ny-open-in">
														<span className="bhq-ny-cur" aria-hidden="true" />
														<div className="bhq-ny-oh">
															<ItemLeadingMark item={item} faceMembers={faceMembers} big />
															<div className="bhq-ny-tx">
																<div className="bhq-ny-item-title">{item.title}</div>
																<ItemSubtitle item={item} prNumber={prNumber} />
															</div>
															<div className="bhq-ny-oh-meta">
																{session?.provider ? (
																	<AgentAvatar
																		provider={session.provider}
																		className="size-icon-md"
																		decorative
																	/>
																) : null}
																{age ? <span className="bhq-ny-age">{age}</span> : null}
																<Button
																	type="button"
																	variant="quiet"
																	size="sm"
																	data-testid="needs-you-open-session"
																	onClick={() => openItem(item)}
																>
																	<ArrowUpRight className="size-icon-sm" aria-hidden="true" />
																	<span>
																		{item.action === "review_plan"
																			? t("shell.needsYou.openCrewSession")
																			: t("shell.needsYou.openSession")}
																	</span>
																</Button>
																{menuTrigger}
															</div>
														</div>

														{item.reasonKey === "askedQuestion" ? (
															<OpenQuestionBody
																item={item}
																session={session}
																job={job}
																members={projectMembers}
																onOpenSession={() => openItem(item)}
															/>
														) : item.reasonKey === "planWaiting" ? (
															<OpenPlanBody
																job={job}
																onReviewPlan={() => openItem(item)}
															/>
														) : item.reasonKey === "ciFailing" ? (
															<div className="bhq-ny-ask" data-testid="needs-you-open-checks">
																<p className="bhq-ny-detail-note">{t("shell.needsYou.checksDetail")}</p>
																{session?.branch && !session.branchNaming ? (
																	<div className="bhq-ny-ctx">
																		<GitBranch className="size-icon-xs shrink-0" aria-hidden="true" />
																		<span className="truncate">{session.branch}</span>
																	</div>
																) : null}
																<div className="bhq-ny-actions-row">
																	<Button
																		type="button"
																		variant="secondary"
																		onClick={() => openItem(item)}
																	>
																		{t("shell.needsYou.openSession")}
																	</Button>
																	{session ? (
																		<Button
																			type="button"
																			variant="primary"
																			disabled={isFixing}
																			data-testid="needs-you-fix-checks"
																			onClick={() => fixChecks(session, item.hostId)}
																		>
																			{isFixing
																				? t("shell.needsYou.fixingChecks")
																				: t("shell.needsYou.fixChecks")}
																		</Button>
																	) : null}
																</div>
															</div>
														) : item.reasonKey === "mergeConflicts" ? (
															<div className="bhq-ny-ask" data-testid="needs-you-open-conflicts">
																<p className="bhq-ny-detail-note">
																	{t("shell.needsYou.mergeConflictsDetail")}
																</p>
																{session?.branch && !session.branchNaming ? (
																	<div className="bhq-ny-ctx">
																		<GitBranch className="size-icon-xs shrink-0" aria-hidden="true" />
																		<span className="truncate">{session.branch}</span>
																	</div>
																) : null}
																<div className="bhq-ny-actions-row">
																	<Button
																		type="button"
																		variant="primary"
																		onClick={() => openItem(item)}
																	>
																		{t("shell.needsYou.openSession")}
																	</Button>
																</div>
															</div>
														) : (
															<div className="bhq-ny-ask" data-testid="needs-you-open-review">
																<p className="bhq-ny-detail-note">
																	{t("shell.needsYou.reviewDetail")}
																</p>
																{session?.branch && !session.branchNaming ? (
																	<div className="bhq-ny-ctx">
																		<GitBranch className="size-icon-xs shrink-0" aria-hidden="true" />
																		<span className="truncate">{session.branch}</span>
																	</div>
																) : null}
																<div className="bhq-ny-actions-row">
																	<Button
																		type="button"
																		variant="primary"
																		data-testid="needs-you-review-changes"
																		onClick={() => openItem(item)}
																	>
																		{t("shell.needsYou.reviewChanges")}
																	</Button>
																</div>
															</div>
														)}
													</BridgePanel>
												</article>
											) : (
												<article
													ref={(node) => {
														if (node) cardRefs.current.set(item.id, node);
														else cardRefs.current.delete(item.id);
													}}
													data-needs-you-item={item.id}
													data-needs-you-reason={item.reasonKey}
													data-open="false"
													data-testid="needs-you-row"
												>
													<BridgePanel tone="default" faceClassName="bhq-ny-row-in">
														<div className="bhq-ny-row">
															<Pressable
																className="bhq-ny-row-trigger"
																data-testid={`needs-you-expand-${item.id}`}
																onClick={() => selectItemAt(index)}
															>
																<ItemLeadingMark item={item} faceMembers={faceMembers} />
																<div className="bhq-ny-tx">
																	<div className="bhq-ny-item-title">{item.title}</div>
																	<ItemSubtitle item={item} prNumber={prNumber} />
																</div>
																{item.reasonKey === "planWaiting" && stepCount > 0 ? (
																	<PlanStepTicks count={stepCount} />
																) : null}
																{age ? <span className="bhq-ny-age">{age}</span> : null}
															</Pressable>

															<div className="bhq-ny-row-actions">
																{item.reasonKey === "planWaiting" ? (
																	<Button
																		type="button"
																		variant="secondary"
																		data-testid={`needs-you-action-${item.id}`}
																		onClick={() => openItem(item)}
																	>
																		{t("shell.needsYou.reviewPlan")}
																	</Button>
																) : item.reasonKey === "ciFailing" && session ? (
																	<Button
																		type="button"
																		variant="secondary"
																		disabled={isFixing}
																		data-testid={`needs-you-action-${item.id}`}
																		onClick={() => fixChecks(session, item.hostId)}
																	>
																		{isFixing
																			? t("shell.needsYou.fixingChecks")
																			: t("shell.needsYou.fixChecks")}
																	</Button>
																) : item.reasonKey === "needsReview" ? (
																	<Button
																		type="button"
																		variant="secondary"
																		data-testid={`needs-you-action-${item.id}`}
																		onClick={() => openItem(item)}
																	>
																		{t("shell.needsYou.reviewChanges")}
																	</Button>
																) : item.reasonKey === "askedQuestion" ? (
																	<Button
																		type="button"
																		variant="secondary"
																		data-testid={`needs-you-action-${item.id}`}
																		onClick={() => selectItemAt(index)}
																	>
																		{t("shell.needsYou.answer")}
																	</Button>
																) : (
																	<Button
																		type="button"
																		variant="secondary"
																		data-testid={`needs-you-action-${item.id}`}
																		onClick={() => openItem(item)}
																	>
																		{t("shell.needsYou.openSession")}
																	</Button>
																)}
																{menuTrigger}
															</div>
														</div>
													</BridgePanel>
												</article>
											)
										}
									</ItemMenuWrapper>
								);
							})}
						</section>
					)}
				</div>
			</div>

			{renameSession ? (
				<ForkSessionRenameDialog
					open
					onOpenChange={(open) => {
						if (!open) setRenameSession(null);
					}}
					session={renameSession}
				/>
			) : null}

			<SessionArchiveConfirmHost
				session={archive.pendingSession}
				onCancel={archive.cancelArchive}
				onConfirm={archive.confirmArchive}
			/>

			<ConfirmDialog
				open={renameJob !== null}
				onOpenChange={(open) => {
					if (!open) setRenameJob(null);
				}}
				title={renameJob ? t("crew.sidebar.renameJob", { title: renameJob.title }) : ""}
				description={null}
				confirmLabel={t("shell.menu.crew.rename")}
				confirmDisabled={!draftJobTitle.trim()}
				onConfirm={commitCrewRename}
			>
				<Input
					ref={renameJobInputRef}
					aria-label={renameJob ? t("crew.sidebar.renameJob", { title: renameJob.title }) : ""}
					value={draftJobTitle}
					onChange={(event) => setDraftJobTitle(event.target.value)}
					onKeyDown={(event) => {
						if (event.key !== "Enter" || event.nativeEvent.isComposing || !draftJobTitle.trim()) return;
						event.preventDefault();
						commitCrewRename();
					}}
				/>
			</ConfirmDialog>
		</main>
	);
}
