// Fork addition (Shell). Bridge Usage page: single-page layout combining local
// agent subscription limits, 24-hour (or multi-day) cost/token bar chart with
// collector totals, and Project/Model/Session/Day breakdown. Cloud is hidden.

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	ChevronLeft,
	ChevronRight,
	Folder,
	Loader2,
	RefreshCw,
	TriangleAlert,
} from "@/components/app-icons";
import {
	agentAccountLabel,
	agentAccountProviderHarness,
	agentAccountProviderNames,
	describeAccountProblem,
	useAgentAccountActions,
	useAgentAccounts,
	type AgentAccount,
	type AgentAccountProvider,
} from "../../hooks/useAgentAccounts";
import { useUsageReport } from "../../hooks/useUsageReport";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { useClockNowMs } from "../../lib/format-time";
import { useNavigateToSession } from "../../lib/navigate-to-session";
import { usePageEscape } from "../../lib/shell/page-escape";
import {
	formatPeriod,
	formatRange,
	formatShare,
	formatTokens,
	formatUsd,
	formatUsdCompact,
} from "../../lib/usage-format";
import {
	formatCountdown,
	groupAccounts,
	limitWindowPace,
	usedPercent,
} from "../../lib/usage-limits";
import {
	partsTotal,
	totalsOf,
	usageByModel,
	usageByPeriod,
	usageByProject,
	usageSeries,
	type UsageReport,
	type UsageUnit,
} from "../../lib/usage-report";
import { cn } from "../../lib/utils";
import { useUiStore } from "../../stores/ui-store";
import { CLOUD_PROJECT_KIND, STANDALONE_WORKSPACE_ID } from "../../types/workspace";
import { AgentAvatar } from "../AgentAvatar";
import { BridgeHorizon } from "../fork/BridgeHorizon";
import { BridgePanel } from "../fork/BridgePanel";
import { formatPlanName } from "../settings/AgentAccountsSection";
import { Button } from "../ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { UsagePricesDialog } from "../usage/UsagePrices";
import "./lists.css";

type BreakdownTab = "project" | "model" | "session" | "day";

const ALL_PROJECTS = "__all__";
const PERIODS = [
	{ days: 1, label: "usage.period.day" },
	{ days: 7, label: "usage.period.week" },
	{ days: 30, label: "usage.period.month" },
	{ days: 90, label: "usage.period.quarter" },
] as const;

const BREAKDOWN_TABS: readonly BreakdownTab[] = ["project", "model", "session", "day"];
const MAX_BREAKDOWN_ROWS = 12;

export interface UsageChartBucket {
	period: string;
	value: number;
	heightPercent: number;
	empty: boolean;
}

/** Builds normalized bar buckets for each period (24 hourly buckets for days=1, daily otherwise). */
export function buildUsageChartBuckets(
	report: Pick<UsageReport, "periods" | "rows" | "sessions">,
	unit: UsageUnit,
): UsageChartBucket[] {
	const series = usageSeries(report, unit);
	const totals = series.values.map((row) => row.reduce((sum, v) => sum + v, 0));
	const peak = Math.max(0, ...totals);
	return series.periods.map((period, index) => {
		const value = totals[index] ?? 0;
		const empty = value <= 0 || peak <= 0;
		return {
			period,
			value,
			heightPercent: empty ? 0 : Math.max(4, Math.round((value / peak) * 100)),
			empty,
		};
	});
}

function pickAxisLabels(
	periods: readonly string[],
	locale: string,
	hourlyCurrent: boolean,
	nowLabel: string,
): string[] {
	if (periods.length === 0) return [];
	if (periods.length <= 5) {
		return periods.map((period, index) =>
			hourlyCurrent && index === periods.length - 1
				? nowLabel
				: formatPeriod(period, locale, "short"),
		);
	}
	const indices = [
		0,
		Math.floor((periods.length - 1) * 0.25),
		Math.floor((periods.length - 1) * 0.5),
		Math.floor((periods.length - 1) * 0.75),
		periods.length - 1,
	];
	return indices.map((idx, pos) =>
		hourlyCurrent && pos === indices.length - 1
			? nowLabel
			: formatPeriod(periods[idx]!, locale, "short"),
	);
}

function UsageShareCell({ ratio, locale }: { ratio: number; locale: string }) {
	const pct = Math.round(ratio * 100);
	return (
		<span className="bhq-usage-share">
			<span aria-hidden="true" className="bhq-usage-share-track">
				<span className="bhq-usage-share-fill" style={{ width: `${pct}%` }} />
			</span>
			<span>{formatShare(ratio, locale)}</span>
		</span>
	);
}

export function ShellUsagePage() {
	const { t, i18n } = useTranslation();
	const locale = i18n.language;
	const showGlobalToast = useUiStore((state) => state.showGlobalToast);
	const openGlobalSettings = useUiStore((state) => state.openGlobalSettings);
	const navigateToSession = useNavigateToSession();

	const [days, setDays] = useState<number>(1);
	const [offset, setOffset] = useState(0);
	const [unit, setUnit] = useState<UsageUnit>("cost");
	const [projectFilter, setProjectFilter] = useState(ALL_PROJECTS);
	const [breakdown, setBreakdown] = useState<BreakdownTab>("project");
	const [refreshPending, setRefreshPending] = useState(false);
	const [pricesFor, setPricesFor] = useState<string | null>(null);
	const nowMs = useClockNowMs(true, 30_000);
	const now = useMemo(() => new Date(nowMs), [nowMs]);

	usePageEscape();

	const workspaces = useWorkspaceQuery({ includeCloud: false }).data;
	const projects = useMemo(
		() =>
			(workspaces ?? []).filter(
				(ws) => !ws.hostId && ws.kind !== CLOUD_PROJECT_KIND,
			),
		[workspaces],
	);
	const projectNames = useMemo(
		() =>
			new Map(
				projects.map((project) => [
					project.id,
					project.id === STANDALONE_WORKSPACE_ID ? t("standalone.workspaceName") : project.name,
				]),
			),
		[projects, t],
	);
	const filterProjects = useMemo(
		() => projects.filter((project) => project.id !== STANDALONE_WORKSPACE_ID),
		[projects],
	);

	const reportQuery = useUsageReport(
		days,
		offset,
		projectFilter === ALL_PROJECTS ? undefined : projectFilter,
	);
	const accountsQuery = useAgentAccounts(true);
	const accountActions = useAgentAccountActions();

	const providerGroups = useMemo(
		() => groupAccounts(accountsQuery.data ?? []),
		[accountsQuery.data],
	);
	const limitCards = useMemo(
		() =>
			providerGroups.flatMap((group) =>
				group.accounts.map((account) => ({
					provider: group.provider,
					account,
					peers: group.accounts,
				})),
			),
		[providerGroups],
	);

	const report = reportQuery.data;
	const totals = useMemo(() => (report ? totalsOf(report.rows) : null), [report]);
	const processed = totals ? partsTotal(totals.tokens) : 0;
	const buckets = useMemo(
		() => (report ? buildUsageChartBuckets(report, unit) : []),
		[report, unit],
	);

	const periodEntry = PERIODS.find((item) => item.days === days) ?? PERIODS[0];
	const periodLabel = t(periodEntry.label);
	const rangeLabel =
		offset > 0 && report ? formatRange(report.since, report.until, locale) : periodLabel.toLocaleLowerCase(locale);

	const axisLabels = useMemo(
		() =>
			report
				? pickAxisLabels(
						report.periods,
						locale,
						report.resolution === "hour" && offset === 0,
						t("shell.lists.usage.axisNow"),
					)
				: [],
		[report, locale, offset, t],
	);

	const seenModels = useMemo(
		() => (report ? [...new Set(report.rows.map((row) => row.model))].sort() : []),
		[report],
	);

	const handleRefresh = async () => {
		setRefreshPending(true);
		try {
			await Promise.all([reportQuery.refetch({ throwOnError: true }), accountActions.refresh()]);
		} catch (error) {
			showGlobalToast(
				t("usage.limits.refreshFailed"),
				error instanceof Error ? error.message : undefined,
				"error",
			);
		} finally {
			setRefreshPending(false);
		}
	};

	const refreshing = refreshPending || reportQuery.isFetching || accountsQuery.isFetching;

	const readout = useMemo(() => {
		const parts = [rangeLabel];
		if (report && totals) {
			parts.push(formatUsd(totals.costNanos, locale));
			parts.push(t("shell.lists.usage.readoutTokens", { tokens: formatTokens(processed, locale) }));
			parts.push(t("usage.sessionCount", { count: report.sessions.length }));
		}
		return parts.join(" · ");
	}, [rangeLabel, report, totals, processed, locale, t]);

	const totalMeasure = totals ? (unit === "cost" ? totals.costNanos : processed) : 0;
	const projectLabel = (projectId?: string) =>
		projectId ? projectNames.get(projectId) ?? projectId : t("usage.noProject");

	const projectBreakdown = useMemo(
		() => (report && breakdown === "project" ? usageByProject(report.sessions, unit).slice(0, MAX_BREAKDOWN_ROWS) : []),
		[report, breakdown, unit],
	);
	const modelBreakdown = useMemo(
		() => (report && breakdown === "model" ? usageByModel(report.rows, unit).slice(0, MAX_BREAKDOWN_ROWS) : []),
		[report, breakdown, unit],
	);
	const sessionBreakdown = useMemo(
		() =>
			report && breakdown === "session"
				? [...report.sessions]
						.sort((a, b) => (unit === "cost" ? b.costNanos - a.costNanos : b.tokens - a.tokens))
						.slice(0, MAX_BREAKDOWN_ROWS)
				: [],
		[report, breakdown, unit],
	);
	const periodBreakdown = useMemo(
		() => (report && breakdown === "day" ? usageByPeriod(report).slice(0, MAX_BREAKDOWN_ROWS) : []),
		[report, breakdown],
	);

	const shareRatio = (costNanos: number, tokens: number) =>
		totalMeasure > 0 ? Math.min(1, Math.max(0, (unit === "cost" ? costNanos : tokens) / totalMeasure)) : 0;

	return (
		<div className="bhq-list-page" data-testid="usage-view">
			<BridgeHorizon />
			<main className="bhq-list-scroll">
				<div className="bhq-list-col bhq-list-col--usage">
					<header className="bhq-list-hd">
						<h1>{t("usage.title")}</h1>
						<p data-bhq-readout="" data-testid="usage-readout">
							{readout}
						</p>
					</header>

					<div className="bhq-list-toolbar">
						<Button
							aria-label={t("usage.period.previous")}
							onClick={() => setOffset((v) => v + 1)}
							size="icon-sm"
							type="button"
							variant="quiet"
						>
							<ChevronLeft aria-hidden="true" className="size-icon-sm" />
						</Button>

						<Select
							onValueChange={(value) => {
								setDays(Number(value));
								setOffset(0);
							}}
							value={String(days)}
						>
							<SelectTrigger
								aria-label={t("usage.period")}
								className="w-[158px]"
								data-testid="usage-period-select"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent align="start">
								{PERIODS.map((period) => (
									<SelectItem key={period.days} value={String(period.days)}>
										{t(period.label)}
									</SelectItem>
								))}
							</SelectContent>
						</Select>

						<Button
							aria-label={t("usage.period.next")}
							disabled={offset === 0}
							onClick={() => setOffset((v) => Math.max(0, v - 1))}
							size="icon-sm"
							type="button"
							variant="quiet"
						>
							<ChevronRight aria-hidden="true" className="size-icon-sm" />
						</Button>

						<span className="bhq-list-toolbar-spacer" />

						<div aria-label={t("usage.unit")} className="bhq-list-seg" role="group">
							{(["cost", "tokens"] as const).map((value) => (
								<button
									aria-pressed={unit === value}
									className="bhq-list-seg-btn"
									data-active={unit === value ? "true" : undefined}
									key={value}
									onClick={() => setUnit(value)}
									type="button"
								>
									{t(`usage.view.${value}`)}
								</button>
							))}
						</div>

						{filterProjects.length > 0 ? (
							<Select onValueChange={setProjectFilter} value={projectFilter}>
								<SelectTrigger
									aria-label={t("usage.projectFilter")}
									className="w-[158px]"
									data-testid="usage-project-filter"
								>
									<span className="inline-flex min-w-0 items-center gap-1.5">
										<Folder aria-hidden="true" className="size-icon-sm shrink-0 text-muted-foreground" />
										<SelectValue />
									</span>
								</SelectTrigger>
								<SelectContent align="end">
									<SelectItem value={ALL_PROJECTS}>{t("usage.allProjects")}</SelectItem>
									{filterProjects.map((project) => (
										<SelectItem key={project.id} value={project.id}>
											{projectNames.get(project.id) ?? project.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						) : null}

						<Button
							disabled={refreshing}
							onClick={() => void handleRefresh()}
							size="sm"
							type="button"
							variant="quiet"
						>
							<RefreshCw
								aria-hidden="true"
								className={cn("size-icon-sm", refreshing && "animate-spin motion-reduce:animate-none")}
							/>
							{t("usage.refresh")}
						</Button>
					</div>

					<section aria-labelledby="usage-limits-heading" data-testid="usage-limits-section">
						<div className="bhq-list-section-head">
							<h2 className="m-0" data-bhq-section-label="" id="usage-limits-heading">
								<span>{t("usage.view.limits")}</span>
								{limitCards.length > 0 ? (
									<span className="bhq-list-section-count">{limitCards.length}</span>
								) : null}
							</h2>
						</div>

						{accountsQuery.isLoading && limitCards.length === 0 ? (
							<BridgePanel>
								<div className="bhq-list-empty">
									<p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
										<Loader2 aria-hidden="true" className="size-icon-sm animate-spin motion-reduce:animate-none" />
										{t("usage.loading")}
									</p>
								</div>
							</BridgePanel>
						) : accountsQuery.error && limitCards.length === 0 ? (
							<BridgePanel tone="hot">
								<div className="bhq-list-alert">
									<p className="m-0" role="alert">
										{accountsQuery.error.message}
									</p>
								</div>
							</BridgePanel>
						) : limitCards.length === 0 ? (
							<BridgePanel>
								<div className="bhq-list-empty">
									<p className="m-0 text-control font-medium text-foreground">
										{t("usage.limits.empty")}
									</p>
									<p className="m-0 max-w-80 text-xs text-muted-foreground">
										{t("usage.limits.emptyBody")}
									</p>
									<Button
										onClick={() => openGlobalSettings("harness")}
										size="sm"
										type="button"
										variant="secondary"
									>
										{t("usage.limits.openSettings")}
									</Button>
								</div>
							</BridgePanel>
						) : (
							<div className="bhq-usage-limits-grid">
								{limitCards.map(({ provider, account, peers }) => (
									<UsageLimitCard
										account={account}
										key={account.id}
										now={now}
										peers={peers}
										provider={provider}
									/>
								))}
							</div>
						)}
					</section>

					<section aria-labelledby="usage-cost-heading" data-testid="usage-cost-section">
						<div className="bhq-list-section-head">
							<h2 className="m-0" data-bhq-section-label="" id="usage-cost-heading">
								<span>{t(unit === "cost" ? "usage.view.cost" : "usage.view.tokens")}</span>
							</h2>
						</div>

						{reportQuery.isLoading && !report ? (
							<BridgePanel>
								<div className="bhq-list-empty">
									<p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
										<Loader2 aria-hidden="true" className="size-icon-sm animate-spin motion-reduce:animate-none" />
										{t("usage.loading")}
									</p>
								</div>
							</BridgePanel>
						) : reportQuery.error && !report ? (
							<BridgePanel tone="hot">
								<div className="bhq-list-alert">
									<p className="m-0" role="alert">
										{reportQuery.error.message}
									</p>
								</div>
							</BridgePanel>
						) : !report || !totals || report.rows.length === 0 ? (
							<BridgePanel>
								<div className="bhq-list-empty" data-testid="usage-empty">
									<p className="m-0 text-control font-medium text-foreground">
										{t("usage.empty.title")}
									</p>
									<p className="m-0 max-w-80 text-xs text-muted-foreground">
										{t("usage.empty.body")}
									</p>
								</div>
							</BridgePanel>
						) : (
							<BridgePanel faceClassName="bhq-usage-cost-in">
								<div>
									<div className="bhq-usage-cost-head">
										<span className="bhq-usage-big" data-testid="usage-big-total">
											{unit === "cost"
												? formatUsd(totals.costNanos, locale)
												: formatTokens(processed, locale)}
										</span>
										<span data-bhq-mono="">
											{unit === "cost"
												? `${t("shell.lists.usage.readoutTokens", { tokens: formatTokens(processed, locale) })} · ${rangeLabel}`
												: `${formatUsd(totals.costNanos, locale)} · ${rangeLabel}`}
										</span>
									</div>

									<div
										aria-label={t(
											report.resolution === "hour"
												? unit === "cost"
													? "usage.chart.hourlyCost"
													: "usage.chart.hourlyTokens"
												: unit === "cost"
													? "usage.chart.dailyCost"
													: "usage.chart.dailyTokens",
										)}
										className="bhq-usage-bars"
										data-resolution={report.resolution}
										data-testid="usage-chart-bars"
										role="img"
									>
										<span aria-hidden="true" className="bhq-usage-gridline" />
										{buckets.map((bucket) => {
											const formattedVal =
												unit === "cost"
													? formatUsdCompact(bucket.value, locale)
													: formatTokens(bucket.value, locale);
											return (
												<Tooltip key={bucket.period}>
													<TooltipTrigger asChild>
														<div
															aria-label={t("usage.chart.barLabel", {
																period: formatPeriod(bucket.period, locale, "long"),
																value: formattedVal,
															})}
															className="bhq-usage-bar-col"
															data-period={bucket.period}
															data-testid="usage-chart-bar"
															tabIndex={0}
														>
															<span
																className={cn(
																	"bhq-usage-bar",
																	bucket.empty && "bhq-usage-bar--empty",
																)}
																style={bucket.empty ? undefined : { height: `${bucket.heightPercent}%` }}
															/>
														</div>
													</TooltipTrigger>
													<TooltipContent side="top" className="tabular-nums">
														{formatPeriod(bucket.period, locale, "long")}: {formattedVal}
													</TooltipContent>
												</Tooltip>
											);
										})}
									</div>

									{axisLabels.length > 0 ? (
										<div aria-hidden="true" className="bhq-usage-axis">
											{axisLabels.map((label, idx) => (
												<span key={`${idx}-${label}`}>{label}</span>
											))}
										</div>
									) : null}
								</div>

								<div className="bhq-usage-totals">
									<div className="bhq-usage-kv">
										<span>{t("usage.totals.processed")}</span>
										<b>{formatTokens(processed, locale)}</b>
									</div>
									<div className="bhq-usage-kv">
										<span>{t("usage.totals.cachedInput")}</span>
										<b>{formatTokens(totals.tokens.cacheRead, locale)}</b>
									</div>
									<div className="bhq-usage-kv">
										<span>{t("usage.totals.output")}</span>
										<b>{formatTokens(totals.tokens.output, locale)}</b>
									</div>
									<div className="bhq-usage-kv">
										<span>{t("usage.totals.cacheSavings")}</span>
										<b className={cn(totals.cacheSavingsNanos > 0 && "bhq-tone-ok")}>
											{formatUsd(totals.cacheSavingsNanos, locale)}
										</b>
									</div>
									<p className="bhq-usage-note">{t("usage.estimateNote")}</p>
								</div>
							</BridgePanel>
						)}
					</section>

					{report && report.rows.length > 0 ? (
						<section aria-labelledby="usage-breakdown-heading" data-testid="usage-breakdown-section">
							<div className="bhq-list-section-head">
								<h2 className="m-0" data-bhq-section-label="" id="usage-breakdown-heading">
									<span>{t("usage.breakdown")}</span>
								</h2>
								<div className="flex items-center gap-2">
									<Button
										onClick={() => setPricesFor("")}
										size="sm"
										type="button"
										variant="quiet"
									>
										{t("usage.prices.title")}
									</Button>
									<div aria-label={t("usage.groupBy")} className="bhq-list-seg" role="group">
										{BREAKDOWN_TABS.map((value) => (
											<button
												aria-pressed={breakdown === value}
												className="bhq-list-seg-btn"
												data-active={breakdown === value ? "true" : undefined}
												key={value}
												onClick={() => setBreakdown(value)}
												type="button"
											>
												{value === "day" && report.resolution === "hour"
													? t("usage.breakdown.hour")
													: t(`usage.breakdown.${value}`)}
											</button>
										))}
									</div>
								</div>
							</div>

							<div
								aria-hidden="true"
								className={cn(
									"bhq-list-colhead bhq-usage-bk-colhead",
									breakdown === "project" ? "bhq-usage-bk-grid" : "bhq-usage-bk-grid--compact",
								)}
							>
								<span>
									{breakdown === "project"
										? t("shell.lists.usage.colProject")
										: breakdown === "model"
											? t("shell.lists.usage.colModel")
											: breakdown === "session"
												? t("shell.lists.usage.colSession")
												: report.resolution === "hour"
													? t("shell.lists.usage.colHour")
													: t("shell.lists.usage.colDay")}
								</span>
								{breakdown === "project" ? (
									<span>{t("shell.lists.usage.colSessions")}</span>
								) : null}
								<span>{t("shell.lists.usage.colTokens")}</span>
								<span>{t("shell.lists.usage.colCost")}</span>
								<span>{t("shell.lists.usage.colShare")}</span>
							</div>

							<BridgePanel faceClassName="bhq-list-panel-in">
								{breakdown === "project" ? (
									<div role="list">
										{projectBreakdown.map((item) => (
											<div
												className="bhq-usage-bk-row bhq-usage-bk-grid"
												data-testid="usage-breakdown-row"
												key={item.projectId || "__none__"}
												role="listitem"
											>
												<span className="bhq-usage-bk-name">
													<Folder aria-hidden="true" className="size-icon-sm shrink-0 text-muted-foreground" />
													<span className="truncate">{projectLabel(item.projectId || undefined)}</span>
												</span>
												<span className="bhq-usage-bk-num">
													{item.sessions.toLocaleString(locale)}
												</span>
												<span className="bhq-usage-bk-num">
													{formatTokens(item.tokens, locale)}
												</span>
												<span className="bhq-usage-bk-num">
													{item.pricedEvents === 0
														? t("usage.notPriced")
														: formatUsd(item.costNanos, locale)}
												</span>
												<UsageShareCell locale={locale} ratio={shareRatio(item.costNanos, item.tokens)} />
											</div>
										))}
									</div>
								) : breakdown === "model" ? (
									<div role="list">
										{modelBreakdown.map((item) => (
											<div
												className="bhq-usage-bk-row bhq-usage-bk-grid--compact"
												data-testid="usage-breakdown-row"
												key={`${item.harness}:${item.model}`}
												role="listitem"
											>
												<span className="bhq-usage-bk-name">
													<AgentAvatar className="size-icon-sm shrink-0" decorative provider={item.harness} />
													<span className="truncate font-mono text-xs">{item.model}</span>
												</span>
												<span className="bhq-usage-bk-num">
													{formatTokens(item.tokens, locale)}
												</span>
												<span className="bhq-usage-bk-num">
													{item.pricedEvents === 0 ? (
														<Button
															onClick={() => setPricesFor(item.model)}
															size="sm"
															type="button"
															variant="link"
														>
															{t("usage.notPriced")}
														</Button>
													) : (
														formatUsd(item.costNanos, locale)
													)}
												</span>
												<UsageShareCell locale={locale} ratio={shareRatio(item.costNanos, item.tokens)} />
											</div>
										))}
									</div>
								) : breakdown === "session" ? (
									<div role="list">
										{sessionBreakdown.map((item) => (
											<div
												className="bhq-usage-bk-row bhq-usage-bk-grid--compact"
												data-testid="usage-breakdown-row"
												key={item.sessionId}
												role="listitem"
											>
												<button
													className="bhq-usage-bk-name border-0 bg-transparent p-0 text-left hover:text-foreground"
													onClick={() => navigateToSession(item.projectId, item.sessionId)}
													type="button"
												>
													<AgentAvatar className="size-icon-sm shrink-0" decorative provider={item.harness} />
													<span className="truncate">{item.title}</span>
												</button>
												<span className="bhq-usage-bk-num">
													{formatTokens(item.tokens, locale)}
												</span>
												<span className="bhq-usage-bk-num">
													{item.pricedEvents === 0
														? t("usage.notPriced")
														: formatUsd(item.costNanos, locale)}
												</span>
												<UsageShareCell locale={locale} ratio={shareRatio(item.costNanos, item.tokens)} />
											</div>
										))}
									</div>
								) : (
									<div role="list">
										{periodBreakdown.map((item) => (
											<div
												className="bhq-usage-bk-row bhq-usage-bk-grid--compact"
												data-testid="usage-breakdown-row"
												key={item.period}
												role="listitem"
											>
												<span className="bhq-usage-bk-name">
													<span className="truncate">{formatPeriod(item.period, locale, "long")}</span>
												</span>
												<span className="bhq-usage-bk-num">
													{formatTokens(item.tokens, locale)}
												</span>
												<span className="bhq-usage-bk-num">
													{item.pricedEvents === 0
														? t("usage.notPriced")
														: formatUsd(item.costNanos, locale)}
												</span>
												<UsageShareCell locale={locale} ratio={shareRatio(item.costNanos, item.tokens)} />
											</div>
										))}
									</div>
								)}
							</BridgePanel>
						</section>
					) : null}
				</div>
			</main>

			<UsagePricesDialog
				model={pricesFor || undefined}
				onOpenChange={(open) => {
					if (!open) setPricesFor(null);
				}}
				open={pricesFor !== null}
				seenModels={seenModels}
			/>
		</div>
	);
}

function UsageLimitCard({
	provider,
	account,
	peers,
	now,
}: {
	provider: AgentAccountProvider;
	account: AgentAccount;
	peers: readonly AgentAccount[];
	now: Date;
}) {
	const { t, i18n } = useTranslation();
	const harness = agentAccountProviderHarness[provider];
	const windows = account.limits?.windows ?? [];
	const fetchedAt = account.limits?.fetchedAt;
	const plan = formatPlanName(account.plan);
	const problem = describeAccountProblem(account, t);
	const issue =
		problem?.text ??
		(account.signedIn
			? null
			: account.loggedIn
				? t("settings.agentAccounts.noSubscription")
				: t("usage.limits.signedOut"));
	const displayName =
		peers.length > 1
			? `${agentAccountProviderNames[provider]} · ${agentAccountLabel(account, peers, t)}`
			: agentAccountProviderNames[provider];

	const primaryPace = useMemo(() => {
		if (!fetchedAt) return null;
		for (const win of windows) {
			const pace = limitWindowPace(win, fetchedAt);
			if (pace) return pace;
		}
		return null;
	}, [windows, fetchedAt]);

	const runsOutIn = primaryPace?.runsOutAt
		? formatCountdown(primaryPace.runsOutAt.toISOString(), now)
		: null;

	return (
		<BridgePanel data-testid="usage-limit-card" faceClassName="bhq-usage-limit-card">
			<div className="bhq-usage-limit-head">
				<AgentAvatar className="size-icon-md shrink-0" decorative provider={harness} />
				<span className="bhq-usage-limit-name">{displayName}</span>
				{plan ? <span data-bhq-mono="">{t("settings.codexAccounts.planLabel", { name: plan })}</span> : null}
			</div>

			{issue ? (
				<p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
					<TriangleAlert aria-hidden="true" className="size-icon-sm shrink-0 bhq-tone-warn" />
					<span>{issue}</span>
				</p>
			) : null}

			{windows.map((win) => {
				const used = Math.round(usedPercent(win.usedPercent));
				const countdown = formatCountdown(win.resetsAt, now);
				const pace = fetchedAt ? limitWindowPace(win, fetchedAt) : null;
				const projected = pace ? Math.min(100, Math.round(pace.atReset)) : null;
				const pctLabel = new Intl.NumberFormat(i18n.language, {
					style: "percent",
					maximumFractionDigits: 0,
				}).format(used / 100);
				const tone = used >= 100 ? "hot" : used >= 75 ? "warn" : undefined;

				return (
					<div className="bhq-usage-win" key={win.id}>
						<div className="bhq-usage-win-head">
							<span>{win.label}</span>
							{countdown ? (
								<span className="bhq-usage-win-reset">
									{t("shell.lists.usage.resetsIn", { value: countdown })}
								</span>
							) : null}
							<b className="bhq-usage-win-pct">{pctLabel}</b>
						</div>
						<div
							aria-label={t("usage.limits.barLabel", { window: win.label, value: pctLabel })}
							aria-valuemax={100}
							aria-valuemin={0}
							aria-valuenow={used}
							className="bhq-usage-track"
							role="progressbar"
						>
							<span className="bhq-usage-fill" data-tone={tone} style={{ width: `${used}%` }} />
							{projected !== null && projected > used ? (
								<span
									aria-hidden="true"
									className="bhq-usage-pace-mark"
									style={{ left: `min(${projected}%, calc(100% - 1px))` }}
								/>
							) : null}
						</div>
					</div>
				);
			})}

			{windows.length === 0 && !issue ? (
				<p className="bhq-usage-pace-text">{t("usage.limits.noWindows")}</p>
			) : null}

			{primaryPace ? (
				<p className={cn("bhq-usage-pace-text", primaryPace.runsOutAt && "bhq-tone-warn")}>
					{primaryPace.runsOutAt
						? runsOutIn
							? t("usage.limits.paceRunsOut", { value: runsOutIn })
							: t("usage.limits.paceRanOut")
						: t("usage.limits.paceUsed", {
								value: new Intl.NumberFormat(i18n.language, {
									style: "percent",
									maximumFractionDigits: 0,
								}).format(Math.min(100, primaryPace.atReset) / 100),
							})}
				</p>
			) : null}
		</BridgePanel>
	);
}
