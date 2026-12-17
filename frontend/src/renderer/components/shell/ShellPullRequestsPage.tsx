// Fork addition (Shell). Bridge Pull requests page: unified PR list aligned
// with the Needs you review count, state/project filters, and session/GitHub actions.

import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleCheck, CircleX, ExternalLink, Folder, Loader2, MessageSquare } from "@/components/app-icons";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { aoBridge } from "../../lib/bridge";
import { formatTimeTerse, useClockNowMs } from "../../lib/format-time";
import { LOCAL_HOST } from "../../lib/hosts";
import { useNavigateToSession } from "../../lib/navigate-to-session";
import {
	collectPullRequests,
	countPullRequestsByState,
	PULL_REQUEST_STATES,
	type PullRequestListRow,
} from "../../lib/pull-requests-list";
import type { NeedsYouItem } from "../../lib/shell/needs-you";
import { usePageEscape } from "../../lib/shell/page-escape";
import { pullRequestsWaitingOnYouCount } from "../../lib/shell/rollups";
import { SHELL_FLAGS } from "../../lib/shell/shell-flags";
import { useNeedsYouForWorkspaces } from "../../lib/shell/use-needs-you";
import { handleTabListKeyDown } from "../../lib/terminal-tabs";
import { cn } from "../../lib/utils";
import { CLOUD_PROJECT_KIND, type PRState, type WorkspaceSummary } from "../../types/workspace";
import { BridgeHorizon } from "../fork/BridgeHorizon";
import { BridgePanel } from "../fork/BridgePanel";
import { prStateIcon } from "../PRPills";
import { Button } from "../ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import "./lists.css";

type PullRequestFilter = PRState | "all";

const PULL_REQUEST_FILTERS: readonly PullRequestFilter[] = ["all", ...PULL_REQUEST_STATES];
const ALL_PROJECTS_VALUE = "__all__";
const EMPTY_WORKSPACES: WorkspaceSummary[] = [];

export interface PullRequestsSummary {
	waitingOnReview: number;
	readyToMerge: number;
	open: number;
	projects: number;
}

export function isPullRequestReadyToMerge(row: PullRequestListRow): boolean {
	const { pr } = row;
	return (
		pr.state === "open" &&
		pr.review === "approved" &&
		pr.ci !== "failing" &&
		pr.mergeability !== "conflicting"
	);
}

export function summarizePullRequests(
	rows: readonly PullRequestListRow[],
	needsYouItems: readonly NeedsYouItem[],
): PullRequestsSummary {
	const waitingOnReview = pullRequestsWaitingOnYouCount(needsYouItems);
	let readyToMerge = 0;
	let open = 0;
	const projectIds = new Set<string>();
	for (const row of rows) {
		if (row.projectId) projectIds.add(row.projectId);
		if (row.pr.state === "open") {
			open += 1;
			if (isPullRequestReadyToMerge(row)) readyToMerge += 1;
		}
	}
	return {
		waitingOnReview,
		readyToMerge,
		open,
		projects: projectIds.size,
	};
}

export function ShellPullRequestsPage() {
	const { t } = useTranslation();
	const hideCloud = !SHELL_FLAGS.showAccountAndSignIn;
	const workspaceQuery = useWorkspaceQuery({ includeCloud: !hideCloud });
	const openSession = useNavigateToSession();
	const [status, setStatus] = useState<PullRequestFilter>("all");
	const [projectFilter, setProjectFilter] = useState<string>(ALL_PROJECTS_VALUE);
	const tabsId = useId();

	usePageEscape();

	const localWorkspaces = useMemo(() => {
		const list = workspaceQuery.data ?? EMPTY_WORKSPACES;
		return list.filter((ws) => (!hideCloud || ws.kind !== CLOUD_PROJECT_KIND) && !ws.hostId);
	}, [workspaceQuery.data, hideCloud]);

	const { items: needsYouItems } = useNeedsYouForWorkspaces(localWorkspaces);
	const waitingOnReviewSessions = useMemo(
		() =>
			new Set(
				needsYouItems
					.filter((item) => item.reasonKey === "needsReview" && item.sessionId)
					.map((item) => item.sessionId!),
			),
		[needsYouItems],
	);

	const allRows = useMemo(() => collectPullRequests(localWorkspaces), [localWorkspaces]);
	const summary = useMemo(
		() => summarizePullRequests(allRows, needsYouItems),
		[allRows, needsYouItems],
	);

	const projectOptions = useMemo(() => {
		const byId = new Map<string, string>();
		for (const row of allRows) {
			if (row.projectId && !byId.has(row.projectId)) {
				byId.set(row.projectId, row.projectName || row.projectId);
			}
		}
		return [...byId.entries()]
			.map(([id, name]) => ({ id, name }))
			.sort((a, b) => a.name.localeCompare(b.name));
	}, [allRows]);

	const projectRows = useMemo(
		() =>
			projectFilter === ALL_PROJECTS_VALUE
				? allRows
				: allRows.filter((row) => row.projectId === projectFilter),
		[allRows, projectFilter],
	);

	const counts = useMemo(
		() => ({ all: projectRows.length, ...countPullRequestsByState(projectRows) }),
		[projectRows],
	);

	const shown = useMemo(
		() => (status === "all" ? projectRows : projectRows.filter((row) => row.pr.state === status)),
		[projectRows, status],
	);

	const nowMs = useClockNowMs(shown.length > 0, 60_000);

	const tabId = (state: PullRequestFilter) => `${tabsId}-tab-${state}`;
	const panelId = `${tabsId}-panel`;

	const tabLabels: Record<PullRequestFilter, string> = {
		all: t("pullRequests.tab.all"),
		open: t("pullRequests.tab.open"),
		draft: t("pullRequests.tab.draft"),
		merged: t("pullRequests.tab.merged"),
		closed: t("pullRequests.tab.closed"),
	};

	const emptyLabels: Record<PullRequestFilter, string> = {
		all: t("pullRequests.empty.all"),
		open: t("pullRequests.empty.open"),
		draft: t("pullRequests.empty.draft"),
		merged: t("pullRequests.empty.merged"),
		closed: t("pullRequests.empty.closed"),
	};

	const readoutParts = [
		summary.waitingOnReview > 0
			? t("shell.lists.prs.readoutWaiting", { count: summary.waitingOnReview })
			: null,
		summary.readyToMerge > 0
			? t("shell.lists.prs.readoutReady", { count: summary.readyToMerge })
			: null,
		t("shell.lists.prs.readoutOpen", { count: summary.open }),
		summary.projects > 0 ? t("shell.lists.prs.readoutProjects", { count: summary.projects }) : null,
	].filter((part): part is string => part !== null);

	return (
		<div className="bhq-list-page" data-testid="pull-requests-view">
			<BridgeHorizon />
			<main className="bhq-list-scroll">
				<div className="bhq-list-col bhq-list-col--prs">
					<header className="bhq-list-hd">
						<h1>{t("pullRequests.title")}</h1>
						<p data-bhq-readout="" data-testid="prs-readout">
							{readoutParts.join(" · ")}
						</p>
					</header>

					<div className="bhq-list-toolbar">
						<div
							aria-label={t("pullRequests.tabs")}
							className="bhq-list-seg"
							onKeyDown={handleTabListKeyDown}
							role="tablist"
						>
							{PULL_REQUEST_FILTERS.map((state) => (
								<button
									aria-controls={panelId}
									aria-selected={status === state}
									className="bhq-list-seg-btn"
									data-active={status === state ? "true" : undefined}
									data-pull-requests-tab={state}
									id={tabId(state)}
									key={state}
									onClick={() => setStatus(state)}
									role="tab"
									tabIndex={status === state ? 0 : -1}
									type="button"
								>
									<span>{tabLabels[state]}</span>
									<span className="bhq-list-seg-count">{counts[state]}</span>
								</button>
							))}
						</div>

						<span className="bhq-list-toolbar-spacer" />

						{projectOptions.length > 0 ? (
							<Select value={projectFilter} onValueChange={setProjectFilter}>
								<SelectTrigger
									aria-label={t("shell.lists.prs.projectFilter")}
									className="w-[160px]"
									data-testid="prs-project-filter"
								>
									<span className="inline-flex min-w-0 items-center gap-1.5">
										<Folder aria-hidden="true" className="size-icon-sm shrink-0 text-muted-foreground" />
										<SelectValue />
									</span>
								</SelectTrigger>
								<SelectContent align="end">
									<SelectItem value={ALL_PROJECTS_VALUE}>{t("shell.lists.prs.allProjects")}</SelectItem>
									{projectOptions.map((option) => (
										<SelectItem key={option.id} value={option.id}>
											{option.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						) : null}
					</div>

					<section aria-labelledby={tabId(status)} id={panelId} role="tabpanel">
						{workspaceQuery.isError ? (
							<BridgePanel className="mt-4" tone="hot">
								<div className="bhq-list-alert" data-pull-requests-error="">
									<p className="m-0" role="alert">
										{t("pullRequests.loadFailed")}
									</p>
									<Button
										onClick={() => void workspaceQuery.refetch()}
										size="sm"
										type="button"
										variant="secondary"
									>
										{t("pullRequests.retry")}
									</Button>
								</div>
							</BridgePanel>
						) : null}

						{workspaceQuery.isLoading && shown.length === 0 ? (
							<BridgePanel className="mt-4">
								<div className="bhq-list-empty">
									<p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
										<Loader2 aria-hidden="true" className="size-icon-sm animate-spin motion-reduce:animate-none" />
										{t("pullRequests.loading")}
									</p>
								</div>
							</BridgePanel>
						) : shown.length === 0 ? (
							workspaceQuery.isError ? null : (
								<BridgePanel className="mt-4">
									<div className="bhq-list-empty" data-pull-requests-empty="">
										<p className="m-0 text-control text-muted-foreground">{emptyLabels[status]}</p>
									</div>
								</BridgePanel>
							)
						) : (
							<>
								<div aria-hidden="true" className="bhq-list-colhead bhq-pr-grid bhq-pr-colhead">
									<span />
									<span>{t("shell.lists.prs.colPullRequest")}</span>
									<span>{t("shell.lists.prs.colChecks")}</span>
									<span>{t("shell.lists.prs.colUpdated")}</span>
								</div>
								<BridgePanel faceClassName="bhq-list-panel-in">
									<ul aria-label={t("pullRequests.list")} className="m-0 list-none p-0" role="list">
										{shown.map((row) => (
											<PullRequestListItem
												key={row.key}
												nowMs={nowMs}
												onOpenExternal={
													row.pr.url ? () => void aoBridge.app.openExternal(row.pr.url) : undefined
												}
												onOpenSession={() =>
													openSession(row.projectId, row.sessionId, row.hostId ?? LOCAL_HOST)
												}
												row={row}
												waitingForReview={waitingOnReviewSessions.has(row.sessionId)}
											/>
										))}
									</ul>
								</BridgePanel>
							</>
						)}
					</section>
				</div>
			</main>
		</div>
	);
}

function PullRequestListItem({
	row,
	nowMs,
	waitingForReview,
	onOpenSession,
	onOpenExternal,
}: {
	row: PullRequestListRow;
	nowMs: number;
	waitingForReview: boolean;
	onOpenSession: () => void;
	onOpenExternal?: () => void;
}) {
	const { t, i18n } = useTranslation();
	const { pr } = row;
	const stateVisual = prStateIcon[pr.state];
	const StateIcon = stateVisual.icon;
	const inFlight = pr.state === "open" || pr.state === "draft";
	const number = t("pr.others.short", { number: pr.number });
	const refLabel = row.projectName
		? `${row.projectName} ${number}`
		: row.repository
			? `${row.repository} ${number}`
			: number;

	const stateLabel: Record<PRState, string> = {
		open: t("pullRequests.tab.open"),
		draft: t("pullRequests.tab.draft"),
		merged: t("pullRequests.tab.merged"),
		closed: t("pullRequests.tab.closed"),
	};

	const hasBlockers =
		inFlight &&
		(pr.ci === "failing" || pr.mergeability === "conflicting" || pr.review === "changes_requested");
	const failingCount = pr.failingChecks?.length ?? 0;

	return (
		<li
			className="bhq-pr-row"
			data-pr-state={pr.state}
			data-pull-request-row={row.key}
			data-testid="pull-request-list-row"
		>
			<span className="bhq-pr-icon" data-state={pr.state}>
				<StateIcon aria-hidden="true" className="size-icon-md" />
			</span>
			<span className="sr-only" data-pull-request-state-label="">
				{stateLabel[pr.state]}
			</span>

			<div className="bhq-pr-main">
				<div className="bhq-pr-text">
					<button className="bhq-pr-title-btn" onClick={onOpenSession} type="button">
						{row.title}
					</button>

					<div className="bhq-pr-meta">
						<span data-pull-request-ref="">{refLabel}</span>
						{inFlight && pr.ci === "failing" ? (
							<span className="bhq-pr-chip bhq-pr-chip--hot" data-pull-request-blocker="">
								{t("shell.lists.prs.blockerChecksFailed")}
							</span>
						) : null}
						{inFlight && pr.mergeability === "conflicting" ? (
							<span className="bhq-pr-chip" data-pull-request-blocker="">
								{t("pr.card.mergeConflict")}
							</span>
						) : null}
						{inFlight && pr.review === "changes_requested" ? (
							<span className="bhq-pr-chip" data-pull-request-blocker="">
								{t("pr.review.changesRequested")}
							</span>
						) : null}
						{pr.state === "open" && !hasBlockers && pr.review === "approved" ? (
							<span className="bhq-tone-ok">· {t("shell.lists.prs.statusApproved")}</span>
						) : null}
						{pr.state === "open" &&
						!hasBlockers &&
						pr.review !== "approved" &&
						(waitingForReview || pr.review === "required") ? (
							<span>· {t("shell.lists.prs.statusWaitingReview")}</span>
						) : null}
						{pr.state !== "open" ? (
							<span>· {stateLabel[pr.state].toLocaleLowerCase(i18n.language)}</span>
						) : null}
						{row.otherSessions > 0 ? (
							<span data-pull-request-others="">
								· {t("pullRequests.otherSessions", { count: row.otherSessions })}
							</span>
						) : null}
					</div>
				</div>

				<div className="bhq-pr-actions">
					<Button onClick={onOpenSession} size="sm" type="button" variant="secondary">
						<MessageSquare aria-hidden="true" className="size-icon-sm" />
						{t("shell.lists.prs.openSession")}
					</Button>
					{onOpenExternal ? (
						<Button onClick={onOpenExternal} size="sm" type="button" variant="quiet">
							<ExternalLink aria-hidden="true" className="size-icon-sm" />
							{t("shell.lists.prs.openOnGitHub")}
						</Button>
					) : null}
				</div>
			</div>

			<span
				className={cn(
					"bhq-pr-checks",
					inFlight && pr.ci === "failing" && "bhq-tone-hot",
					inFlight && pr.ci === "passing" && "bhq-tone-ok",
					inFlight && pr.ci === "pending" && "bhq-tone-accent",
				)}
				data-testid="pull-request-checks"
			>
				{inFlight && pr.ci === "failing" ? (
					<>
						<CircleX aria-hidden="true" className="size-icon-sm shrink-0" />
						<span>
							{failingCount > 0
								? t("shell.lists.prs.checksFailingCount", { count: failingCount })
								: t("shell.lists.prs.checksFailing")}
						</span>
					</>
				) : inFlight && pr.ci === "pending" ? (
					<>
						<Loader2 aria-hidden="true" className="size-icon-sm shrink-0 animate-spin motion-reduce:animate-none" />
						<span>{t("shell.lists.prs.checksRunning")}</span>
					</>
				) : inFlight && pr.ci === "passing" ? (
					<>
						<CircleCheck aria-hidden="true" className="size-icon-sm shrink-0" />
						<span>{t("shell.lists.prs.checksPassing")}</span>
					</>
				) : (
					"—"
				)}
			</span>

			<time className="bhq-pr-age" dateTime={pr.updatedAt}>
				{formatTimeTerse(pr.updatedAt, nowMs)}
			</time>
		</li>
	);
}
