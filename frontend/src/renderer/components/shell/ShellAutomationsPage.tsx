// Fork addition (Shell). Bridge Automations page: summary readout, filters,
// inline switch & Run now + row actions menu, starter templates, and shared
// AutomationDetails / AutomationFormDialog (preserving General Remote access link).

import { useCallback, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import {
	CircleCheck,
	CircleX,
	Clock,
	Ellipsis,
	FileText,
	Folder,
	GitPullRequest,
	ListChecks,
	Loader2,
	Pause,
	Pencil,
	Play,
	Plus,
	Search,
	Trash2,
} from "@/components/app-icons";
import { useAgentReadinessQuery } from "../../hooks/useAgentReadinessQuery";
import {
	useAutomations,
	useCreateAutomation,
	useDeleteAutomation,
	useRunAutomation,
	useUpdateAutomation,
	type Automation,
	type CreateAutomationInput,
} from "../../hooks/useAutomations";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { describeSchedule, WEEKDAY_CODES, type WeekdayCode } from "../../lib/automation-schedule";
import { AUTOMATION_TEMPLATES, type AutomationTemplateID } from "../../lib/automation-templates";
import { parseTimestampMs } from "../../lib/shell/needs-you";
import { usePageEscape } from "../../lib/shell/page-escape";
import { SHELL_FLAGS } from "../../lib/shell/shell-flags";
import { cn } from "../../lib/utils";
import { CLOUD_PROJECT_KIND, STANDALONE_WORKSPACE_ID } from "../../types/workspace";
import { AgentAvatar } from "../AgentAvatar";
import {
	AutomationDetails,
	AutomationFormDialog,
	displayRelativeTime,
	useScheduleLabel,
} from "../AutomationsView";
import { ConfirmDialog } from "../ConfirmDialog";
import { BridgeHorizon } from "../fork/BridgeHorizon";
import { BridgePanel } from "../fork/BridgePanel";
import { Button } from "../ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import "./lists.css";

type StatusFilter = "all" | "enabled" | "paused";
const STATUS_FILTERS: readonly StatusFilter[] = ["all", "enabled", "paused"];
const ALL_PROJECTS_VALUE = "__all__";
const TEMPLATE_ICONS = {
	daily_pr_review_v1: GitPullRequest,
	daily_issue_triage_v1: ListChecks,
	weekly_release_notes_v1: FileText,
} as const;

function rowDomId(id: string): string {
	return `shell-automation-row-${id}`;
}

function formatCompactTime24(hour: number, minute: number): string {
	return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function firstLine(text: string): string {
	const line = text
		.split(/\r?\n/)
		.map((part) => part.trim())
		.find(Boolean);
	return line ?? "";
}

function isAutomationRunning(item: Automation): boolean {
	return (
		Boolean(item.activeRun) ||
		item.latestRun?.status === "running" ||
		(item.latestRun?.status === "pending" && (item.enabled || Boolean(item.latestRun.manual)))
	);
}

export function ShellAutomationsPage() {
	const { t, i18n } = useTranslation();
	const locale = i18n.resolvedLanguage;
	const scheduleLabel = useScheduleLabel();
	const hideCloud = !SHELL_FLAGS.showAccountAndSignIn;

	const query = useAutomations();
	const rawWorkspaces = useWorkspaceQuery({ includeCloud: !hideCloud }).data ?? [];
	const workspaces = useMemo(
		() => rawWorkspaces.filter((ws) => (!hideCloud || ws.kind !== CLOUD_PROJECT_KIND) && !ws.hostId),
		[rawWorkspaces, hideCloud],
	);
	const harnesses = useAgentReadinessQuery().data?.agents ?? [];

	const create = useCreateAutomation();
	const update = useUpdateAutomation();
	const remove = useDeleteAutomation();
	const runNow = useRunAutomation();

	const [search, setSearch] = useState("");
	const [status, setStatus] = useState<StatusFilter>("all");
	const [projectFilter, setProjectFilter] = useState(ALL_PROJECTS_VALUE);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [createOpen, setCreateOpen] = useState(false);
	const [starter, setStarter] = useState<AutomationTemplateID>("custom");
	const [editTarget, setEditTarget] = useState<Automation | null>(null);
	const [deleteTarget, setDeleteTarget] = useState<Automation | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	const automations = query.data ?? [];

	const projectName = useCallback(
		(id: string) =>
			id === STANDALONE_WORKSPACE_ID
				? t("standalone.workspaceName")
				: workspaces.find((ws) => ws.id === id)?.name ?? id,
		[workspaces, t],
	);

	const projectOptions = useMemo(() => {
		const seen = new Map<string, string>();
		for (const item of automations) {
			if (!seen.has(item.projectId)) seen.set(item.projectId, projectName(item.projectId));
		}
		return [...seen.entries()]
			.map(([id, name]) => ({ id, name }))
			.sort((a, b) => a.name.localeCompare(b.name));
	}, [automations, projectName]);

	const visibleAutomations = useMemo(() => {
		const needle = search.trim().toLocaleLowerCase();
		return [...automations]
			.filter((item) => {
				if (status === "enabled" && !item.enabled) return false;
				if (status === "paused" && item.enabled) return false;
				if (projectFilter !== ALL_PROJECTS_VALUE && item.projectId !== projectFilter) return false;
				if (!needle) return true;
				return `${item.displayName} ${projectName(item.projectId)} ${firstLine(item.prompt)}`
					.toLocaleLowerCase()
					.includes(needle);
			})
			.sort((left, right) => {
				if (left.enabled !== right.enabled) return left.enabled ? -1 : 1;
				const leftNext = left.trigger === "call" ? Number.POSITIVE_INFINITY : parseTimestampMs(left.nextRunAt) || Number.POSITIVE_INFINITY;
				const rightNext = right.trigger === "call" ? Number.POSITIVE_INFINITY : parseTimestampMs(right.nextRunAt) || Number.POSITIVE_INFINITY;
				return leftNext === rightNext ? left.displayName.localeCompare(right.displayName) : leftNext - rightNext;
			});
	}, [automations, status, projectFilter, search, projectName]);

	const selected = visibleAutomations.find((item) => item.id === selectedId) ?? null;

	useEffect(() => {
		if (selectedId && !selected) setSelectedId(null);
	}, [selectedId, selected]);

	const closeDetails = useCallback(() => {
		const id = selectedId;
		flushSync(() => setSelectedId(null));
		if (id) document.getElementById(rowDomId(id))?.focus();
	}, [selectedId]);

	usePageEscape({
		onDismissLayer: () => {
			if (!selectedId) return false;
			closeDetails();
			return true;
		},
	});

	const openCreate = (template: AutomationTemplateID = "custom") => {
		setStarter(template);
		setCreateOpen(true);
	};

	const handleToggle = async (item: Automation, enabled: boolean) => {
		setActionError(null);
		try {
			await update.mutateAsync({ id: item.id, body: { enabled } });
		} catch (error) {
			setActionError(error instanceof Error ? error.message : t("automations.updateError"));
		}
	};

	const handleRunNow = async (item: Automation) => {
		setActionError(null);
		try {
			await runNow.mutateAsync(item.id);
		} catch (error) {
			setActionError(error instanceof Error ? error.message : String(error));
		}
	};

	const statusCounts: Record<StatusFilter, number> = useMemo(() => {
		let enabled = 0;
		for (const item of automations) {
			if (item.enabled) enabled += 1;
		}
		return { all: automations.length, enabled, paused: automations.length - enabled };
	}, [automations]);

	const soonestNextRun = useMemo(() => {
		let bestMs = Number.POSITIVE_INFINITY;
		let bestIso: string | undefined;
		for (const item of automations) {
			if (!item.enabled || item.trigger === "call" || !item.nextRunAt) continue;
			const ms = parseTimestampMs(item.nextRunAt);
			if (ms > 0 && ms < bestMs) {
				bestMs = ms;
				bestIso = item.nextRunAt;
			}
		}
		return bestIso;
	}, [automations]);

	const readout = useMemo(() => {
		const parts = [
			t("shell.lists.automations.readoutEnabled", { count: statusCounts.enabled }),
			t("shell.lists.automations.readoutPaused", { count: statusCounts.paused }),
		];
		if (soonestNextRun) {
			parts.push(
				t("shell.lists.automations.readoutNextRun", {
					time: displayRelativeTime(new Date(soonestNextRun), t, locale),
				}),
			);
		}
		return parts.join(" · ");
	}, [statusCounts, soonestNextRun, t, locale]);

	const clearFilters = () => {
		setSearch("");
		setStatus("all");
		setProjectFilter(ALL_PROJECTS_VALUE);
	};

	return (
		<div className="bhq-list-page" data-testid="automations-view">
			<BridgeHorizon />
			<main className="@container/automations bhq-list-body">
				<div className={cn("bhq-list-scroll", selected && "@max-3xl/automations:hidden")}>
					<div className="bhq-list-col bhq-list-col--automations">
						<header className="bhq-list-hd">
							<h1>{t("automations.title")}</h1>
							<p data-bhq-readout="" data-testid="automations-readout">
								{readout}
							</p>
						</header>

						<div className="bhq-list-toolbar">
							<div className="bhq-list-search">
								<Search aria-hidden="true" className="bhq-list-search-icon size-icon-sm" />
								<Input
									aria-label={t("automations.search")}
									className="bhq-list-search-input"
									onChange={(event) => setSearch(event.target.value)}
									placeholder={t("automations.search")}
									type="search"
									value={search}
								/>
							</div>

							{projectOptions.length > 0 ? (
								<Select value={projectFilter} onValueChange={setProjectFilter}>
									<SelectTrigger
										aria-label={t("shell.lists.automations.projectFilter")}
										className="w-[160px]"
										data-testid="automations-project-filter"
									>
										<span className="inline-flex min-w-0 items-center gap-1.5">
											<Folder aria-hidden="true" className="size-icon-sm shrink-0 text-muted-foreground" />
											<SelectValue />
										</span>
									</SelectTrigger>
									<SelectContent align="start">
										<SelectItem value={ALL_PROJECTS_VALUE}>
											{t("automations.filter.allProjects")}
										</SelectItem>
										{projectOptions.map((option) => (
											<SelectItem key={option.id} value={option.id}>
												{option.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							) : null}

							<div
								aria-label={t("automations.filter.status")}
								className="bhq-list-seg"
								role="group"
							>
								{STATUS_FILTERS.map((value) => (
									<button
										aria-pressed={status === value}
										className="bhq-list-seg-btn"
										data-active={status === value ? "true" : undefined}
										key={value}
										onClick={() => setStatus(value)}
										type="button"
									>
										<span>{t(`automations.filter.${value}`)}</span>
										<span className="bhq-list-seg-count">{statusCounts[value]}</span>
									</button>
								))}
							</div>

							<span className="bhq-list-toolbar-spacer" />

							<Button
								data-testid="automations-new"
								onClick={() => openCreate()}
								size="sm"
								type="button"
								variant="primary"
							>
								<Plus aria-hidden="true" className="size-icon-sm" />
								{t("automations.new")}
							</Button>
						</div>

						{actionError ? (
							<BridgePanel className="mt-4" tone="hot">
								<div className="bhq-list-alert">
									<p className="m-0" role="alert">
										{actionError}
									</p>
								</div>
							</BridgePanel>
						) : null}

						{query.isLoading ? (
							<BridgePanel className="mt-4">
								<div className="bhq-list-empty">
									<p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
										<Loader2 aria-hidden="true" className="size-icon-sm animate-spin motion-reduce:animate-none" />
										{t("automations.loading")}
									</p>
								</div>
							</BridgePanel>
						) : query.error ? (
							<BridgePanel className="mt-4" tone="hot">
								<div className="bhq-list-alert">
									<p className="m-0" role="alert">
										{query.error.message}
									</p>
								</div>
							</BridgePanel>
						) : automations.length === 0 ? (
							<BridgePanel className="mt-4">
								<div className="bhq-list-empty">
									<Clock aria-hidden="true" className="size-icon-lg text-passive" />
									<p className="m-0 text-control text-muted-foreground">{t("automations.empty.title")}</p>
									<Button onClick={() => openCreate()} size="sm" type="button" variant="secondary">
										{t("automations.new")}
									</Button>
								</div>
							</BridgePanel>
						) : visibleAutomations.length === 0 ? (
							<BridgePanel className="mt-4">
								<div className="bhq-list-empty">
									<p className="m-0 text-control text-foreground">{t("automations.noMatches")}</p>
									<Button onClick={clearFilters} size="sm" type="button" variant="quiet">
										{t("automations.clearFilters")}
									</Button>
								</div>
							</BridgePanel>
						) : (
							<>
								<div aria-hidden="true" className="bhq-list-colhead bhq-au-grid">
									<span />
									<span>{t("shell.lists.automations.colAutomation")}</span>
									<span>{t("shell.lists.automations.colProject")}</span>
									<span>{t("shell.lists.automations.colSchedule")}</span>
									<span>{t("shell.lists.automations.colLastRun")}</span>
									<span>{t("shell.lists.automations.colNextRun")}</span>
									<span />
								</div>
								<BridgePanel faceClassName="bhq-list-panel-in">
									<div role="list">
										{visibleAutomations.map((item) => (
											<AutomationListRow
												busy={update.isPending}
												item={item}
												key={item.id}
												locale={locale}
												onDelete={() => setDeleteTarget(item)}
												onEdit={() => setEditTarget(item)}
												onRunNow={() => void handleRunNow(item)}
												onSelect={() => setSelectedId(selected?.id === item.id ? null : item.id)}
												onToggle={(enabled) => void handleToggle(item, enabled)}
												projectName={projectName(item.projectId)}
												runNowPending={runNow.isPending}
												selected={selected?.id === item.id}
											/>
										))}
									</div>
								</BridgePanel>
							</>
						)}

						<section aria-labelledby="shell-automation-templates">
							<div className="bhq-list-section-head">
								<h2
									className="m-0"
									data-bhq-section-label=""
									id="shell-automation-templates"
								>
									<span>{t("shell.lists.automations.startWithTemplate")}</span>
									<span className="bhq-list-section-count">{AUTOMATION_TEMPLATES.length}</span>
								</h2>
							</div>
							<div className="bhq-au-templates" data-testid="automations-templates">
								{AUTOMATION_TEMPLATES.map((template) => {
									const Icon = TEMPLATE_ICONS[template.id];
									return (
										<BridgePanel key={template.id}>
											<button
												className="bhq-au-tpl-btn"
												data-testid={`automation-template-${template.id}`}
												onClick={() => openCreate(template.id)}
												type="button"
											>
												<Icon aria-hidden="true" className="size-icon-md shrink-0 bhq-tone-accent" />
												<span className="min-w-0 flex-1">
													<span className="block truncate bhq-au-tpl-title">
														{t(`automations.template.${template.id}`)}
													</span>
													<span className="block truncate bhq-au-tpl-sched">
														{scheduleLabel(template.rrule)}
													</span>
												</span>
												<Plus aria-hidden="true" className="size-icon-sm shrink-0 bhq-tone-accent" />
											</button>
										</BridgePanel>
									);
								})}
							</div>
						</section>
					</div>
				</div>

				{selected ? (
					<AutomationDetails
						busy={update.isPending}
						item={selected}
						key={selected.id}
						onClose={closeDetails}
						onDelete={() => setDeleteTarget(selected)}
						onEdit={() => setEditTarget(selected)}
						onRunNow={() => void handleRunNow(selected)}
						onToggle={(enabled) => handleToggle(selected, enabled)}
						projectName={projectName(selected.projectId)}
						runNowPending={runNow.isPending}
					/>
				) : null}
			</main>

			<AutomationFormDialog
				busy={create.isPending}
				error={create.error?.message ?? null}
				harnesses={harnesses}
				initialTemplateId={starter}
				onOpenChange={setCreateOpen}
				onSubmit={async (input) => {
					if (input.runsOn !== "local") return;
					const { runsOn: _runsOn, ...body } = input;
					await create.mutateAsync(body as CreateAutomationInput);
					setCreateOpen(false);
				}}
				open={createOpen}
				workspaces={workspaces}
			/>

			<AutomationFormDialog
				automation={editTarget ?? undefined}
				busy={update.isPending}
				error={update.error?.message ?? null}
				harnesses={harnesses}
				onOpenChange={(open) => {
					if (!open) setEditTarget(null);
				}}
				onSubmit={async (input) => {
					if (!editTarget || input.runsOn !== "local") return;
					const { runsOn: _runsOn, ...body } = input;
					await update.mutateAsync({ id: editTarget.id, body });
					setEditTarget(null);
				}}
				open={Boolean(editTarget)}
				workspaces={workspaces}
			/>

			<ConfirmDialog
				busy={remove.isPending}
				confirmLabel={t("automations.delete.confirm")}
				description={t("automations.delete.description", { name: deleteTarget?.displayName })}
				destructive
				error={remove.error?.message ?? null}
				onConfirm={() => {
					if (!deleteTarget) return;
					remove.mutate(deleteTarget.id, { onSuccess: () => setDeleteTarget(null) });
				}}
				onOpenChange={(open) => {
					if (!open) setDeleteTarget(null);
				}}
				open={Boolean(deleteTarget)}
				title={t("automations.delete.title")}
			/>
		</div>
	);
}

function AutomationListRow({
	item,
	projectName,
	locale,
	selected,
	busy,
	runNowPending,
	onSelect,
	onToggle,
	onRunNow,
	onEdit,
	onDelete,
}: {
	item: Automation;
	projectName: string;
	locale?: string;
	selected: boolean;
	busy: boolean;
	runNowPending: boolean;
	onSelect: () => void;
	onToggle: (enabled: boolean) => void;
	onRunNow: () => void;
	onEdit: () => void;
	onDelete: () => void;
}) {
	const { t } = useTranslation();
	const running = isAutomationRunning(item);
	const failed = item.enabled && item.latestRun?.status === "failed";
	const failedAt = item.latestRun?.finishedAt ?? item.latestRun?.scheduledFor;
	const completedAt = item.latestRun?.finishedAt ?? item.latestRun?.startedAt ?? item.latestRun?.scheduledFor;
	const canRunNow = item.trigger !== "call";

	const scheduleParts = useMemo(() => {
		if (item.trigger === "call") {
			return { cadence: t("automations.whenCalled"), time: "" };
		}
		const summary = describeSchedule(item.rrule);
		const time = summary.time ? formatCompactTime24(summary.time.hour, summary.time.minute) : "";
		switch (summary.kind) {
			case "daily":
				return { cadence: t("automations.customFrequency.daily"), time };
			case "weekdays":
				return { cadence: t("automations.customFrequency.weekdays"), time };
			case "weekly": {
				const shortDay = (day: WeekdayCode) =>
					new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(
						new Date(Date.UTC(2026, 0, 5 + WEEKDAY_CODES.indexOf(day))),
					);
				const days =
					summary.days.length === 1
						? t(`automations.weekday.${summary.days[0]}`)
						: summary.days.map(shortDay).join(", ");
				return { cadence: days, time };
			}
			case "monthly":
				return { cadence: t("automations.summary.monthly", { day: summary.day }), time };
			default:
				return { cadence: t("automations.summary.custom"), time };
		}
	}, [item.trigger, item.rrule, t, locale]);

	const lastRun = useMemo(() => {
		if (running) return { text: t("automations.runStatus.running"), tone: "bhq-tone-accent" };
		if (failed && failedAt) {
			return {
				text: t("automations.failedOn", {
					date: new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(
						new Date(failedAt),
					),
				}),
				tone: "bhq-tone-hot",
			};
		}
		if (item.latestRun && completedAt) {
			return {
				text: displayRelativeTime(new Date(completedAt), t, locale),
				tone: item.enabled ? "bhq-tone-ok" : "bhq-tone-muted",
			};
		}
		return { text: "—", tone: "bhq-tone-muted" };
	}, [running, failed, failedAt, item.latestRun, item.enabled, completedAt, t, locale]);

	const nextRunText = !item.enabled
		? t("automations.paused")
		: item.trigger === "call"
			? t("automations.whenCalled")
			: item.nextRunAt
				? displayRelativeTime(new Date(item.nextRunAt), t, locale)
				: "—";

	return (
		<div
			className="bhq-au-row"
			data-automation-id={item.id}
			data-enabled={String(item.enabled)}
			data-selected={selected ? "true" : undefined}
			data-testid="automation-row"
			role="listitem"
		>
			<span className="bhq-au-mark" aria-hidden="true">
				{!item.enabled ? (
					<Pause className="size-icon-sm bhq-tone-muted" />
				) : running ? (
					<Loader2 className="size-icon-sm bhq-tone-accent animate-spin motion-reduce:animate-none" />
				) : failed ? (
					<CircleX className="size-icon-sm bhq-tone-hot" />
				) : item.latestRun ? (
					<CircleCheck className="size-icon-sm bhq-tone-ok" />
				) : (
					<Clock className="size-icon-sm bhq-tone-muted" />
				)}
			</span>

			<button
				aria-expanded={selected}
				className="bhq-au-trigger"
				id={rowDomId(item.id)}
				onClick={onSelect}
				type="button"
			>
				<span className="bhq-au-name">{item.displayName}</span>
				<span className="bhq-au-sub">{firstLine(item.prompt)}</span>
			</button>

			<span className="bhq-au-project">
				{item.harness ? (
					<AgentAvatar className="size-icon-sm shrink-0" decorative provider={item.harness} />
				) : (
					<Folder aria-hidden="true" className="size-icon-sm shrink-0 text-muted-foreground" />
				)}
				<span className="truncate">{projectName}</span>
			</span>

			<span className="bhq-au-sched">
				<span className="bhq-au-sched-cadence">{scheduleParts.cadence}</span>
				{scheduleParts.time ? <b className="bhq-au-sched-time">{scheduleParts.time}</b> : null}
			</span>

			<span className={cn("bhq-au-run", lastRun.tone)}>{lastRun.text}</span>

			<div className="bhq-au-next-slot">
				<span
					className={cn("bhq-au-run bhq-au-next-text", !item.enabled && "bhq-tone-muted")}
					data-runnable={canRunNow ? "true" : undefined}
				>
					{nextRunText}
				</span>
				{canRunNow ? (
					<Button
						aria-label={t("automations.cloud.runNow.aria", { name: item.displayName })}
						className="bhq-au-run-now"
						data-testid={`automation-run-now-${item.id}`}
						disabled={running || runNowPending}
						onClick={onRunNow}
						size="sm"
						type="button"
						variant="secondary"
					>
						<Play aria-hidden="true" className="size-icon-xs" />
						{t("automations.cloud.runNow")}
					</Button>
				) : null}
			</div>

			<div className="bhq-au-controls">
				<Switch
					aria-label={t(item.enabled ? "automations.disable" : "automations.enable", {
						name: item.displayName,
					})}
					checked={item.enabled}
					disabled={busy}
					onCheckedChange={onToggle}
				/>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button
							aria-label={t("shell.lists.automations.rowActions", { name: item.displayName })}
							size="icon-sm"
							type="button"
							variant="quiet"
						>
							<Ellipsis aria-hidden="true" className="size-icon-sm" />
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" className="min-w-44">
						{canRunNow ? (
							<DropdownMenuItem disabled={running || runNowPending} onSelect={onRunNow}>
								<Play aria-hidden="true" className="size-icon-sm" />
								{t("automations.cloud.runNow")}
							</DropdownMenuItem>
						) : null}
						<DropdownMenuItem onSelect={onEdit}>
							<Pencil aria-hidden="true" className="size-icon-sm" />
							{t("automations.details.edit")}
						</DropdownMenuItem>
						<DropdownMenuSeparator />
						<DropdownMenuItem onSelect={onDelete} variant="destructive">
							<Trash2 aria-hidden="true" className="size-icon-sm" />
							{t("automations.details.delete")}
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
		</div>
	);
}
