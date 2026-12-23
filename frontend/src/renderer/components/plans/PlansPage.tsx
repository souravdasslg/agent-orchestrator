// Fork addition (Plans). The Plans page: every piece of work with its plan, or one plan in full.

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, PanelBottomClose, PictureInPicture2, Pin } from "@/components/app-icons";
import { dragStyle, noDragStyle, topbarTitleClass } from "../PageTopbar";
import { BridgeHorizon } from "../fork/BridgeHorizon";
import { Button } from "../ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import type { PlansNavTarget } from "../../../shared/plans-window";
import { usePlan, usePlans } from "../../hooks/usePlans";
import { groupPlans } from "../../lib/plans/plan-board";
import type { NeedsYouItem } from "../../lib/shell/needs-you";
import { ShellHeader } from "../shell/ShellHeader";
import { PlanBoard } from "./PlanBoard";
import { PlanFullView } from "./PlanFullView";
import { planDisplayTitle } from "./PlanGlyphs";
import "./plans.css";

const ALL_PROJECTS_VALUE = "__all__";

export interface PlansProjectOption {
	id: string;
	name: string;
}

export interface PlansPageProps {
	initialPlanId?: string;
	initialStepId?: string;
	projectId?: string;
	projects?: readonly PlansProjectOption[];
	needsYou?: readonly NeedsYouItem[];
	mode?: "main" | "popout";
	keepOnTop?: boolean;
	onProjectChange?: (projectId: string | undefined) => void;
	onToggleKeepOnTop?: () => void;
	/** Called when a plan is opened in full, or left again. */
	onPlanChange?: (planId: string | undefined) => void;
	onPopOut?: (planId?: string) => void;
	onDockBack?: (planId?: string) => void;
	onOpenTarget?: (target: PlansNavTarget) => void;
}

export function PlansPage({
	initialPlanId,
	initialStepId,
	projectId,
	projects,
	needsYou,
	mode = "main",
	keepOnTop = false,
	onProjectChange,
	onToggleKeepOnTop,
	onPlanChange,
	onPopOut,
	onDockBack,
	onOpenTarget,
}: PlansPageProps) {
	const { t } = useTranslation();
	const [showOlder, setShowOlder] = useState(false);
	const [selectedProjectId, setSelectedProjectId] = useState<string | undefined>(projectId);
	const [knownProjects, setKnownProjects] = useState<readonly PlansProjectOption[]>([]);
	const [openedId, setOpenedId] = useState<string | undefined>(initialPlanId);

	useEffect(() => {
		setSelectedProjectId(projectId);
	}, [projectId]);

	const listQuery = usePlans(selectedProjectId, { older: showOlder, enabled: true, source: "all" });
	const plans = listQuery.data ?? [];

	useEffect(() => {
		if (plans.length === 0) return;
		setKnownProjects((prev) => {
			const byId = new Map(prev.map((item) => [item.id, item.name]));
			let changed = false;
			for (const plan of plans) {
				if (plan.projectId && !byId.has(plan.projectId)) {
					byId.set(plan.projectId, plan.projectName || plan.projectId);
					changed = true;
				}
			}
			return changed ? [...byId.entries()].map(([id, name]) => ({ id, name })) : prev;
		});
	}, [plans]);

	const projectOptions = useMemo(() => {
		const byId = new Map<string, string>();
		for (const item of projects ?? []) byId.set(item.id, item.name);
		for (const item of knownProjects) {
			if (!byId.has(item.id)) byId.set(item.id, item.name);
		}
		if (selectedProjectId && !byId.has(selectedProjectId)) {
			byId.set(selectedProjectId, selectedProjectId);
		}
		return [...byId.entries()]
			.map(([id, name]) => ({ id, name }))
			.sort((a, b) => a.name.localeCompare(b.name));
	}, [projects, knownProjects, selectedProjectId]);

	const handleProjectSelect = (value: string) => {
		const next = value === ALL_PROJECTS_VALUE ? undefined : value;
		setSelectedProjectId(next);
		setOpenedId(undefined);
		onProjectChange?.(next);
	};

	useEffect(() => setOpenedId(initialPlanId), [initialPlanId]);
	const openPlan = (id: string | undefined) => {
		setOpenedId(id);
		onPlanChange?.(id);
	};

	const opened = usePlan(openedId, { enabled: Boolean(openedId), source: "all" }).data;
	const openedTitle = openedId ? (opened ? planDisplayTitle(opened, t) : "") : undefined;
	const groups = useMemo(() => groupPlans(listQuery.data ?? [], needsYou), [listQuery.data, needsYou]);
	const counts = [
		groups.needs.length > 0 ? t("plans.board.status.needs", { count: groups.needs.length }) : null,
		groups.working.length > 0 ? t("plans.board.status.working", { count: groups.working.length }) : t("plans.board.status.nothing"),
	];
	const headerStatus = openedId ? "" : counts.filter(Boolean).join(" · ");

	return (
		<div className="plans-root" data-testid="plans-page">
			<BridgeHorizon />
			{mode === "main" ? (
				<ShellHeader
					data-testid="plans-header"
					title={openedTitle ?? t("plans.title")}
					parent={openedId ? { label: t("plans.title"), onSelect: () => openPlan(undefined), testId: "plans-back" } : undefined}
					meta={headerStatus ? <span data-bhq-readout="" data-testid="plans-header-status">{headerStatus}</span> : undefined}
					actions={
						<>
							{projectOptions.length > 0 && !openedId ? (
								<Select
									value={selectedProjectId ?? ALL_PROJECTS_VALUE}
									onValueChange={handleProjectSelect}
								>
									<SelectTrigger
										aria-label={t("plans.header.projectFilter")}
										className="w-[160px]"
										data-testid="plans-project-filter"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent align="end">
										<SelectItem value={ALL_PROJECTS_VALUE}>{t("plans.header.allProjects")}</SelectItem>
										{projectOptions.map((option) => (
											<SelectItem key={option.id} value={option.id}>
												{option.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							) : null}
							{onPopOut ? (
								<Button
									type="button"
									size="sm"
									variant="secondary"
									data-testid="plans-pop-out"
									onClick={() => onPopOut(openedId)}
								>
									<PictureInPicture2 className="size-icon-sm" aria-hidden="true" />
									<span className="bhq-hdr-label">{t("studio.popOut")}</span>
								</Button>
							) : null}
						</>
					}
				/>
			) : (
				<header className="plans-header" data-mode="popout" style={dragStyle}>
					{openedId ? (
						<Button type="button" size="sm" variant="quiet" style={noDragStyle} data-testid="plans-back" onClick={() => openPlan(undefined)}>
							{t("plans.title")}
							<ChevronRight className="size-icon-sm" aria-hidden="true" />
						</Button>
					) : null}
					<span className={topbarTitleClass}>{openedTitle ?? t("plans.title")}</span>
					<span className="plans-header-status" data-testid="plans-header-status">
						{headerStatus}
					</span>
					<span className="flex-1" />
					<div className="flex items-center gap-1" style={noDragStyle}>
						{onToggleKeepOnTop ? (
							<Button
								type="button"
								size="icon-sm"
								variant="quiet"
								aria-label={t("studio.keepOnTop")}
								aria-pressed={keepOnTop}
								title={t("studio.keepOnTop")}
								data-active={keepOnTop ? "true" : undefined}
								data-testid="plans-keep-on-top"
								onClick={onToggleKeepOnTop}
							>
								<Pin className="size-icon-md" aria-hidden="true" />
							</Button>
						) : null}
						{onDockBack ? (
							<>
								<span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
								<Button
									type="button"
									size="sm"
									variant="quiet"
									data-testid="plans-dock-back"
									onClick={() => onDockBack(openedId)}
								>
									<PanelBottomClose className="size-icon-md" aria-hidden="true" />
									<span>{t("studio.dockBack")}</span>
								</Button>
							</>
						) : null}
					</div>
				</header>
			)}

			<div className="plans-body">
				{openedId ? (
					<PlanFullView key={openedId} planId={openedId} initialStepId={initialStepId} onOpenTarget={onOpenTarget} />
				) : (
					<PlanBoard
						groups={groups}
						loading={listQuery.isLoading}
						showOlder={showOlder}
						onToggleOlder={() => setShowOlder((v) => !v)}
						onOpenPlan={openPlan}
						onOpenTarget={onOpenTarget}
					/>
				)}
			</div>
		</div>
	);
}
