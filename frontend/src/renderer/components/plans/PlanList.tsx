// Fork addition (Plans). Left 292px grouped plans list:
// Waiting for you, Running, Finished today, and "Show older" for >24h Claude Code plans.

import { useTranslation } from "react-i18next";
import { formatShortAge } from "../../lib/plans/plans-duration";
import type { PlanSummary } from "../../lib/plans/plans-types";
import { PlanFaces, PlanMetaIcon, PlanMiniBar, PlanStateGlyph, planDisplayTitle, sourceLabel } from "./PlanGlyphs";

export interface PlanListProps {
	plans: PlanSummary[];
	selectedId?: string;
	onSelect: (planId: string) => void;
	showOlder: boolean;
	onToggleOlder: () => void;
	nowMs: number;
}

function PlanListRow({
	plan,
	selected,
	onSelect,
	nowMs,
}: {
	plan: PlanSummary;
	selected: boolean;
	onSelect: () => void;
	nowMs: number;
}) {
	const { t } = useTranslation();

	const metaLine = (() => {
		if (plan.readError) {
			return `${sourceLabel(plan.source, plan.harness, t)} · ${t("plans.list.couldNotRead")}`;
		}
		if (plan.state === "waiting") {
			return plan.source === "crew" ? t("plans.list.waitingForYes") : t("plans.list.sessionWaiting");
		}
		if (plan.source === "claude_plan") return t("plans.list.planFile");
		if (plan.source === "claude_tasks") return t("plans.list.taskList");
		const src = sourceLabel(plan.source, plan.harness, t);
		const prefix = plan.projectName ? `${plan.projectName} · ${src}` : src;
		if (plan.state === "finished" && plan.startedAt && plan.updatedAt) {
			const durMin = Math.max(1, Math.round((Date.parse(plan.updatedAt) - Date.parse(plan.startedAt)) / 60_000));
			return `${prefix} · ${durMin}m`;
		}
		return prefix;
	})();

	const trailing = (() => {
		if (plan.state === "waiting") return formatShortAge(plan.updatedAt, nowMs);
		if (plan.source === "claude_plan") return "";
		if (plan.total > 0) return `${plan.done}/${plan.total}`;
		return "";
	})();

	const showMini = plan.source !== "claude_plan" && plan.state !== "waiting" && (plan.stepStates?.length ?? 0) > 0;

	return (
		<button
			type="button"
			className="plans-item"
			data-testid={`plan-row-${plan.id}`}
			data-selected={selected ? "true" : undefined}
			aria-current={selected ? "true" : undefined}
			onClick={onSelect}
		>
			<span className="plans-item-glyph">
				<PlanStateGlyph source={plan.source} state={plan.state} total={plan.total} />
			</span>
			<span className="plans-item-tx">
				<b className="plans-item-title">{planDisplayTitle(plan, t)}</b>
				<span className="plans-item-meta">
					{plan.source === "crew" && plan.faces && plan.faces.length > 0 ? (
						<PlanFaces faces={plan.faces} size={14} max={2} />
					) : (
						<PlanMetaIcon source={plan.source} />
					)}
					<span className="truncate">{metaLine}</span>
				</span>
				{showMini ? <PlanMiniBar states={plan.stepStates} /> : null}
			</span>
			{trailing ? <span className="plans-item-ct">{trailing}</span> : null}
		</button>
	);
}

export function PlanList({ plans, selectedId, onSelect, showOlder, onToggleOlder, nowMs }: PlanListProps) {
	const { t } = useTranslation();

	const active = plans.filter((p) => !p.older);
	const older = plans.filter((p) => p.older);

	const waiting = active.filter((p) => p.state === "waiting" || (p.state === "idle" && p.source === "session" && p.total > 0));
	const running = active.filter((p) => p.state === "running" || (p.state === "idle" && !(p.source === "session" && p.total > 0)));
	const finished = active.filter((p) => p.state === "finished");

	return (
		<aside className="plans-list" aria-label={t("plans.list.aria")} data-testid="plans-list">
			{active.length === 0 && !showOlder ? (
				<div className="px-4 py-6 text-[12.5px]" style={{ color: "var(--plans-text-muted)" }}>
					{t("plans.list.empty")}
				</div>
			) : null}

			{waiting.length > 0 ? (
				<section>
					<div className="plans-group-head">
						<span>{t("plans.list.waiting")}</span>
						<i className="plans-group-count">{waiting.length}</i>
					</div>
					{waiting.map((p) => (
						<PlanListRow key={p.id} plan={p} selected={p.id === selectedId} onSelect={() => onSelect(p.id)} nowMs={nowMs} />
					))}
				</section>
			) : null}

			{running.length > 0 ? (
				<section>
					<div className="plans-group-head">
						<span>{t("plans.list.running")}</span>
						<i className="plans-group-count">{running.length}</i>
					</div>
					{running.map((p) => (
						<PlanListRow key={p.id} plan={p} selected={p.id === selectedId} onSelect={() => onSelect(p.id)} nowMs={nowMs} />
					))}
				</section>
			) : null}

			{finished.length > 0 ? (
				<section>
					<div className="plans-group-head">
						<span>{t("plans.list.finishedToday")}</span>
						<i className="plans-group-count">{finished.length}</i>
					</div>
					{finished.map((p) => (
						<PlanListRow key={p.id} plan={p} selected={p.id === selectedId} onSelect={() => onSelect(p.id)} nowMs={nowMs} />
					))}
				</section>
			) : null}

			{showOlder && older.length > 0 ? (
				<section>
					<div className="plans-group-head">
						<span>{t("plans.list.older")}</span>
						<i className="plans-group-count">{older.length}</i>
					</div>
					{older.map((p) => (
						<PlanListRow key={p.id} plan={p} selected={p.id === selectedId} onSelect={() => onSelect(p.id)} nowMs={nowMs} />
					))}
				</section>
			) : null}

			<button
				type="button"
				className="plans-show-older"
				data-testid="plans-show-older"
				onClick={onToggleOlder}
			>
				{showOlder ? t("plans.list.hideOlder") : t("plans.list.showOlder")}
			</button>
		</aside>
	);
}
