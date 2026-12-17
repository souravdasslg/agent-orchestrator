import { CheckStateGlyph, type PRCheckState } from "@aoagents/product-ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	ArrowUpRight,
	ChevronDown,
	ChevronRight,
	GitPullRequest,
	Loader2,
} from "@/components/app-icons";
import { useCloudCp } from "../../../hooks/useCloudCp";
import { usePRDetailsLoad } from "../../../hooks/usePRDetailsLoad";
import { usePRNoChecksClock } from "../../../hooks/usePRNoChecksClock";
import type { SessionPRSummary } from "../../../hooks/useSessionScmSummary";
import { workspaceQueryKeyForHost } from "../../../hooks/useWorkspaceQuery";
import { apiErrorException } from "../../../lib/api-error-exception";
import { clientForSessionHost } from "../../../lib/host-clients";
import { sessionUiKey } from "../../../lib/hosts";
import {
	prCheckState,
	prChecksUrl,
	prDetailsStatus,
	prDetailsStatusMessage,
	prsSpanRepositories,
	sessionBranchPR,
} from "../../../lib/pr-display";
import { usesPreviewWorkspaceData as usePreviewData } from "../../../lib/preview-mode";
import { cn } from "../../../lib/utils";
import { sessionIsActive, type WorkspaceSession, type WorkspaceSummary } from "../../../types/workspace";
import { checkKeys, checkTone, listedChecks, PR_CHECKS_SHOWN, sortedChecks } from "../../PRCardDetails";
import { PRPills, prFocusKey, sortSessionPRs } from "../../PRPills";
import { useSessionPR } from "../../PRTabPane";
import { ProductExternalLink } from "../../ProductExternalLink";
import { Pressable } from "../../ui/pressable";
import { Skeleton } from "../../ui/skeleton";
import { Switch } from "../../ui/switch";
import "./details.css";

type Check = SessionPRSummary["ci"]["checks"][number];

type FoldGroupKey = "inProgress" | "passed" | "skipped";

const FOLD_GROUPS: readonly { key: FoldGroupKey; states: PRCheckState[] }[] = [
	{ key: "inProgress", states: ["running", "pending"] },
	{ key: "passed", states: ["passed"] },
	{ key: "skipped", states: ["skipped"] },
];

type CheckSegmentCounts = {
	passed: number;
	failed: number;
	running: number;
};

const PROGRESS_SEGMENTS: readonly { key: keyof CheckSegmentCounts; className: string }[] = [
	{ key: "passed", className: "bg-success" },
	{ key: "failed", className: "bg-error" },
	{ key: "running", className: "bg-status-working" },
];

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

function useAutoInjectCIPolicy(session: WorkspaceSession, hostId?: string) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const workspaceKey = workspaceQueryKeyForHost(hostId);
	const { client: cloudClient } = useCloudCp();
	const [enabled, setEnabled] = useState(session.autoInjectCI ?? true);

	useEffect(() => {
		setEnabled(session.autoInjectCI ?? true);
	}, [hostId, session.id, session.autoInjectCI]);

	const save = useMutation({
		mutationFn: async (autoInjectCI: boolean) => {
			if (usePreviewData) return;
			if (session.cloud) {
				await cloudClient.setSessionAutoInjectCI(session.cloud.orgId, session.id, autoInjectCI);
				return;
			}
			const { error, response } = await clientForSessionHost(hostId).PATCH(
				"/api/v1/sessions/{sessionId}/auto-inject-ci",
				{
					params: { path: { sessionId: session.id } },
					body: { autoInjectCI },
				},
			);
			if (error) throw apiErrorException(error, t("inspector.ci.autoInjectError", { status: response.status }));
		},
		onMutate: async (autoInjectCI) => {
			await queryClient.cancelQueries({ queryKey: workspaceKey });
			const previous = queryClient.getQueryData<WorkspaceSummary[]>(workspaceKey);
			queryClient.setQueryData<WorkspaceSummary[]>(workspaceKey, (current) =>
				updateSessionAutoInjectCI(current, session.id, autoInjectCI),
			);
			return { previous };
		},
		onError: (_error, _next, context) => {
			setEnabled(session.autoInjectCI ?? true);
			if (context?.previous) queryClient.setQueryData(workspaceKey, context.previous);
		},
		onSettled: () => {
			void queryClient.invalidateQueries({ queryKey: workspaceKey });
		},
	});

	return {
		enabled,
		isPending: save.isPending,
		error: save.error instanceof Error ? save.error.message : null,
		toggle: (next: boolean) => {
			setEnabled(next);
			save.mutate(next);
		},
	};
}

function ChecksFoldSection({
	checks,
	checksUrl,
	defaultOpen,
	groupKey,
	label,
}: {
	checks: readonly Check[];
	checksUrl?: string;
	defaultOpen: boolean;
	groupKey: FoldGroupKey;
	label: string;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(defaultOpen);
	const shown = checks.slice(0, PR_CHECKS_SHOWN);
	const hidden = checks.length - shown.length;
	const keys = checkKeys(shown);

	return (
		<section aria-label={label} className="min-w-0" data-checks-fold={groupKey} data-testid={`checks-fold-${groupKey}`}>
			<Pressable
				aria-expanded={open}
				className="flex min-h-6 w-full items-center gap-1.5 rounded-sm px-1 text-left text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
				onClick={() => setOpen((current) => !current)}
			>
				{open ? (
					<ChevronDown aria-hidden="true" className="size-icon-xs shrink-0" />
				) : (
					<ChevronRight aria-hidden="true" className="size-icon-xs shrink-0" />
				)}
				<span className="tabular-nums">{label}</span>
			</Pressable>
			{open ? (
				<ul className="m-0 mt-1 flex min-w-0 list-none flex-col gap-1 pl-5">
					{shown.map((check, index) => {
						const state = prCheckState[check.status];
						const name = <span className="min-w-0 truncate">{check.name}</span>;
						return (
							<li className="flex min-h-5 min-w-0 items-center gap-2 text-xs text-foreground" key={keys[index]}>
								<CheckStateGlyph size="sm" state={state} />
								{check.url ? (
									<ProductExternalLink
										className="inline-flex min-w-0 items-center gap-1 underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
										href={check.url}
									>
										{name}
									</ProductExternalLink>
								) : (
									name
								)}
								<span className="sr-only">{t(`pr.checks.group.${state}`)}</span>
							</li>
						);
					})}
					{hidden > 0 ? (
						<li className="flex min-h-5 min-w-0 items-center pl-5 text-xs text-passive">
							{checksUrl ? (
								<ProductExternalLink
									className="underline-offset-2 hover:text-foreground hover:underline"
									href={checksUrl}
								>
									{t("pr.checks.more", { count: hidden })}
								</ProductExternalLink>
							) : (
								t("pr.checks.more", { count: hidden })
							)}
						</li>
					) : null}
				</ul>
			) : null}
		</section>
	);
}

export interface ChecksTabProps {
	session: WorkspaceSession;
	prs: readonly SessionPRSummary[];
	hostId?: string;
	onOpenPullRequest?: (url: string) => void;
}

export function ChecksTab({ session, prs, hostId, onOpenPullRequest }: ChecksTabProps) {
	const { t } = useTranslation();
	const branchPR = sessionBranchPR(session, [...prs]);
	const defaultPR = branchPR ?? sortSessionPRs([...prs])[0];
	const [selectedKey, setSelectedKey] = useState<string | undefined>(() =>
		defaultPR ? prFocusKey(defaultPR) : undefined,
	);
	const focusedSummary = prs.find((candidate) => prFocusKey(candidate) === selectedKey) ?? defaultPR;
	const livePR = useSessionPR(session, focusedSummary?.url ?? "", hostId);
	const pr = livePR ?? focusedSummary;
	const detailsFailed = usePRDetailsLoad(pr, session.id, hostId, Boolean(pr) && !session.cloud);
	usePRNoChecksClock(pr ? [pr] : []);

	const autoFix = useAutoInjectCIPolicy(session, hostId);
	const guest = session.cloud?.shared === true;

	if (!pr) {
		return (
			<div className="select-text px-4 py-3 text-xs text-passive" role="tabpanel">
				{t("pr.tab.noChecks")}
			</div>
		);
	}

	const listed = listedChecks(pr);
	const checks = sortedChecks(listed.checks);
	const decidingChecks = checks.filter((check) => checkTone[check.status].key !== "skipped");
	const failedChecks = sortedChecks(
		checks.filter((check) => check.status === "failed" || check.status === "cancelled"),
	);
	const countOf = (key: keyof CheckSegmentCounts) =>
		decidingChecks.filter((check) => checkTone[check.status].key === key).length;
	const counts: CheckSegmentCounts = {
		passed: countOf("passed"),
		failed: countOf("failed"),
		running: countOf("running"),
	};
	const showBar = listed.complete && decidingChecks.length > 0;
	const checksUrl = prChecksUrl(pr);
	const loaded = Boolean(pr.detailsObservedAt);
	const detailsStatus = prDetailsStatus(pr, { cloud: Boolean(session.cloud), failed: detailsFailed });
	const bannerState: "failed" | "running" | "passed" | null =
		failedChecks.length > 0 || pr.ci.state === "failing"
			? "failed"
			: counts.running > 0 || pr.ci.state === "pending"
				? "running"
				: decidingChecks.length > 0 && counts.passed === decidingChecks.length
					? "passed"
					: pr.ci.state === "passing"
						? "passed"
						: null;

	const foldGroups = FOLD_GROUPS.map((group) => ({
		...group,
		checks: sortedChecks(checks.filter((check) => group.states.includes(prCheckState[check.status]))),
	})).filter((group) => group.checks.length > 0);
	const onlyPasses = failedChecks.length === 0 && foldGroups.every((group) => group.key !== "inProgress");
	const shownFailed = failedChecks.slice(0, PR_CHECKS_SHOWN);
	const hiddenFailed = failedChecks.length - shownFailed.length;
	const failedKeys = checkKeys(shownFailed);
	const activelyFixing = autoFix.enabled && sessionIsActive(session) && !guest;

	return (
		<div
			aria-label={t("shell.details.checks.aria")}
			className="select-text"
			data-shell-details-checks="true"
			data-testid="details-checks-tab"
			role="tabpanel"
		>
			{prs.length > 1 ? (
				<PRPills
					branchPR={branchPR}
					focused={pr}
					onFocus={(next) => setSelectedKey(prFocusKey(next))}
					prs={[...prs]}
					showRepository={prsSpanRepositories([...prs])}
				/>
			) : null}

			{bannerState ? (
				<div
					className="flex items-center justify-between gap-2 rounded-md px-3 py-2 text-xs"
					data-shell-checks-banner={bannerState}
					data-testid="details-checks-banner"
				>
					<span className="inline-flex min-w-0 items-center gap-2 font-medium text-foreground">
						<CheckStateGlyph size="sm" state={bannerState} />
						<span className="truncate">
							{bannerState === "failed"
								? t("shell.details.checks.failedBanner")
								: bannerState === "running"
									? t("shell.details.checks.runningBanner")
									: t("shell.details.checks.passedBanner")}
						</span>
					</span>
					{bannerState === "failed" ? (
						<span className="shrink-0 font-mono text-caption text-error">
							{t("shell.details.checks.mergeBlocked")}
						</span>
					) : null}
				</div>
			) : null}

			<div className="flex flex-col gap-2">
				<div className="flex items-baseline justify-between gap-2">
					<h3 className="m-0 text-xs font-medium text-foreground">
						{t("shell.details.checks.heading", { number: pr.number })}
					</h3>
					{showBar ? (
						<span className="shrink-0 text-xs tabular-nums text-muted-foreground" data-testid="details-checks-tally">
							{t("shell.details.checks.passedOfTotal", {
								passed: counts.passed,
								total: decidingChecks.length,
							})}
						</span>
					) : null}
				</div>

				{showBar ? (
					<div
						aria-label={t("shell.details.tabs.checks")}
						aria-valuemax={decidingChecks.length}
						aria-valuemin={0}
						aria-valuenow={counts.passed}
						aria-valuetext={t("pr.tab.checksPassed", { passed: counts.passed, total: decidingChecks.length })}
						className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted"
						data-testid="details-checks-progress"
						role="progressbar"
					>
						{PROGRESS_SEGMENTS.map(({ key, className }) =>
							counts[key] > 0 ? (
								<span
									className={cn("h-full", className)}
									data-segment={key}
									key={key}
									style={{ flexGrow: counts[key], flexBasis: 0 }}
								/>
							) : null,
						)}
					</div>
				) : null}
			</div>

			{checks.length > 0 ? (
				<div className="flex flex-col gap-2.5">
					{shownFailed.length > 0 ? (
						<ul
							aria-label={t("pr.checks.group.failed")}
							className="m-0 flex list-none flex-col gap-2 p-0"
							data-testid="details-checks-failed-list"
						>
							{shownFailed.map((check, index) => {
								const isCancelled = check.status === "cancelled";
								const statusText = isCancelled
									? t("shell.details.checks.status.cancelled")
									: t("shell.details.checks.status.failed");
								return (
									<li
										className="flex flex-col gap-1.5 rounded-md px-3 py-2"
										data-shell-checks-failed-card="true"
										data-testid="details-checks-failed-item"
										key={failedKeys[index]}
									>
										<div className="flex min-w-0 items-center gap-2 text-xs">
											<CheckStateGlyph size="sm" state={isCancelled ? "skipped" : "failed"} />
											{check.url ? (
												<ProductExternalLink
													className="inline-flex min-w-0 items-center gap-1 font-medium text-foreground underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
													href={check.url}
												>
													<span className="truncate">{check.name}</span>
													<ArrowUpRight aria-hidden="true" className="size-icon-xs shrink-0 text-muted-foreground" />
												</ProductExternalLink>
											) : (
												<span className="min-w-0 truncate font-medium text-foreground">{check.name}</span>
											)}
											<span className="ml-auto shrink-0 font-mono text-caption text-error">
												{statusText}
											</span>
										</div>
										{activelyFixing && !isCancelled ? (
											<div className="flex items-center gap-2 pl-5 text-caption text-muted-foreground">
												<span className="inline-flex items-center gap-1 font-medium text-foreground">
													<Loader2 aria-hidden="true" className="size-icon-xs animate-spin text-primary" />
													{t("shell.details.checks.fixing")}
												</span>
												<span className="font-mono text-passive">
													{t("shell.details.checks.sentToSession")}
												</span>
											</div>
										) : null}
									</li>
								);
							})}
							{hiddenFailed > 0 ? (
								<li className="px-1 text-xs text-passive">
									{checksUrl ? (
										<ProductExternalLink
											className="underline-offset-2 hover:text-foreground hover:underline"
											href={checksUrl}
										>
											{t("pr.checks.more", { count: hiddenFailed })}
										</ProductExternalLink>
									) : (
										t("pr.checks.more", { count: hiddenFailed })
									)}
								</li>
							) : null}
						</ul>
					) : null}

					{foldGroups.length > 0 ? (
						<div className="flex flex-col gap-1.5" data-testid="details-checks-folds">
							{foldGroups.map((group) => (
								<ChecksFoldSection
									checks={group.checks}
									checksUrl={checksUrl}
									defaultOpen={group.key === "inProgress" || (group.key === "passed" && onlyPasses)}
									groupKey={group.key}
									key={group.key}
									label={t(`pr.checks.count.${group.key}`, { count: group.checks.length })}
								/>
							))}
						</div>
					) : null}

					{listed.complete ? null : (
						<p className="m-0 text-xs text-passive" data-testid="details-checks-failing-only">
							{t("pr.checks.failingOnly")}
						</p>
					)}
				</div>
			) : loaded ? (
				<p className="m-0 text-xs text-passive">{t("pr.tab.noChecks")}</p>
			) : detailsStatus === "pending" || detailsStatus === undefined ? (
				<Skeleton aria-hidden="true" className="h-4 w-36 max-w-full" data-testid="details-checks-loading" />
			) : (
				<p className="m-0 text-xs text-passive">{t(prDetailsStatusMessage[detailsStatus])}</p>
			)}

			{!guest ? (
				<div className="flex flex-col gap-1 border-t border-border pt-3" data-testid="details-checks-autofix">
					<div className="flex items-center justify-between gap-3">
						<label
							className="min-w-0 text-xs font-medium text-foreground"
							htmlFor={`details-fix-checks-${sessionUiKey(session.id, hostId)}`}
						>
							{t("shell.details.checks.fixFailing")}
						</label>
						<Switch
							aria-label={t("shell.details.checks.fixFailing")}
							checked={autoFix.enabled}
							disabled={autoFix.isPending}
							id={`details-fix-checks-${sessionUiKey(session.id, hostId)}`}
							onCheckedChange={autoFix.toggle}
						/>
					</div>
					<p className="m-0 text-caption leading-normal text-muted-foreground">
						{t("shell.details.checks.fixFailingDescription")}
					</p>
					{autoFix.error ? (
						<p className="m-0 text-xs leading-normal text-error" role="status">
							{autoFix.error}
						</p>
					) : null}
				</div>
			) : null}

			{onOpenPullRequest ? (
				<div className="border-t border-border pt-2.5">
					<Pressable
						className="flex w-full items-center gap-2 rounded-(--radius-control) px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-interactive-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
						data-testid="details-checks-open-pr"
						onClick={() => onOpenPullRequest(pr.url)}
					>
						<GitPullRequest aria-hidden="true" className="size-icon-sm shrink-0" />
						<span className="min-w-0 flex-1 truncate">
							{t("shell.details.checks.openPullRequest", { number: pr.number })}
						</span>
						<ChevronRight aria-hidden="true" className="size-icon-xs shrink-0 text-passive" />
					</Pressable>
				</div>
			) : null}
		</div>
	);
}
