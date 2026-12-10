// Fork addition (Plans). Right 330px detail panel for the picked step or stage item.

import type { TFunction } from "i18next";
import { Clapperboard, Columns3, MessageSquare, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatClockHHMM, formatClockHHMMSS, formatStepDuration } from "../../lib/plans/plans-duration";
import type { PlanDetail as PlanDetailModel, PlanRevisionSummary, PlanStageItem, PlanTimedStep } from "../../lib/plans/plans-types";
import { CrewFace } from "../crew/CrewFace";
import { PlanPenIcon } from "./PlanGlyphs";

export interface PlanDetailProps {
	plan: PlanDetailModel;
	selectedStep?: PlanTimedStep | null;
	selectedStageItem?: PlanStageItem | null;
	nowMs: number;
	onOpenSession?: (projectId: string, sessionId: string) => void;
	onOpenBoard?: (projectId: string) => void;
	onOpenRoom?: (projectId: string, jobId: string) => void;
	onOpenStudio?: (projectId: string) => void;
}

function statusWord(status: PlanTimedStep["status"], t: TFunction): string {
	switch (status) {
		case "in_progress":
			return t("plans.step.statusInProgress");
		case "completed":
			return t("plans.step.statusCompleted");
		case "dropped":
			return t("plans.step.statusDropped");
		default:
			return t("plans.step.statusPending");
	}
}

function revisionDescription(rev: PlanRevisionSummary, idx: number, t: TFunction) {
	if (idx === 0) return <span>{t("plans.detail.revSteps", { count: rev.stepCount })}</span>;
	if (rev.added > 0 && rev.dropped > 0) {
		return (
			<span>
				<span className="plans-plus">+{rev.added}</span>{" "}
				<span style={{ color: "var(--plans-text-faint)" }}>−{rev.dropped}</span>
			</span>
		);
	}
	if (rev.added > 0) {
		return (
			<span>
				<span className="plans-plus">+{rev.added}</span>{" "}
				{t("plans.detail.revAdded", { count: rev.added }).replace(`+${rev.added} `, "")}
			</span>
		);
	}
	if (rev.dropped > 0) {
		return <span style={{ color: "var(--plans-text-faint)" }}>{t("plans.detail.revDropped", { count: rev.dropped })}</span>;
	}
	if (rev.completedSteps && rev.completedSteps.length > 0) {
		return <span>{t("plans.detail.revStepDone", { step: rev.completedSteps[0] })}</span>;
	}
	return <span>{t("plans.detail.revUpdated")}</span>;
}

export function PlanDetail({
	plan,
	selectedStep,
	selectedStageItem,
	nowMs,
	onOpenSession,
	onOpenBoard,
	onOpenRoom,
	onOpenStudio,
}: PlanDetailProps) {
	const { t } = useTranslation();

	if (plan.source === "claude_plan") {
		return (
			<aside className="plans-detail" data-testid="plan-detail">
				<div className="plans-detail-cap">
					{selectedStageItem
						? t("plans.step.caption", {
								index: selectedStageItem.index,
								total: plan.total,
								status: selectedStageItem.checked ? t("plans.step.statusCompleted") : t("plans.step.statusPending"),
							})
						: t("plans.list.planFile")}
				</div>
				<div className="plans-detail-ti">{selectedStageItem ? selectedStageItem.text : plan.title}</div>
				<dl className="plans-kv">
					{plan.updatedAt ? (
						<>
							<dt>{t("plans.detail.fileUpdated")}</dt>
							<dd>{formatClockHHMM(plan.updatedAt)}</dd>
						</>
					) : null}
				</dl>
				{selectedStageItem ? (
					<>
						<div className="plans-sec-head">
							<span>{t("plans.detail.fullText")}</span>
						</div>
						<div className="plans-note">{selectedStageItem.fullText}</div>
					</>
				) : null}
			</aside>
		);
	}

	const step = selectedStep ?? plan.steps?.find((s) => s.status === "in_progress") ?? plan.steps?.[0] ?? null;
	const activeTotal = plan.total || (plan.steps?.filter((s) => !s.dropped).length ?? 0);
	const duration = step ? formatStepDuration(step.startedAt, step.endedAt, nowMs) : "";

	return (
		<aside className="plans-detail" data-testid="plan-detail">
			{step ? (
				<>
					<div className="plans-detail-cap">
						{t("plans.step.caption", {
							index: step.index,
							total: activeTotal,
							status: statusWord(step.status, t),
						})}
					</div>
					<div className="plans-detail-ti">{step.text}</div>

					<dl className="plans-kv">
						{plan.source === "crew" && step.owner ? (
							<>
								<dt>{t("plans.detail.owner")}</dt>
								<dd>
									<span className="inline-flex overflow-hidden rounded-full" style={{ width: 16, height: 16 }}>
										<CrewFace member={{ look: step.owner.look ?? "violet.conductor" }} size="xs" />
									</span>
									<span>{step.owner.name}</span>
								</dd>
							</>
						) : null}

						{plan.source === "crew" && plan.pen ? (
							<>
								<dt>{t("plans.detail.pen")}</dt>
								<dd>
									<PlanPenIcon size={12} />
									<span>
										{plan.pen.since
											? t("plans.detail.penSince", { name: plan.pen.name, time: formatClockHHMM(plan.pen.since) })
											: plan.pen.name}
									</span>
								</dd>
							</>
						) : null}

						{plan.source !== "crew" && step.startedAt ? (
							<>
								<dt>{t("plans.detail.started")}</dt>
								<dd>{formatClockHHMMSS(step.startedAt)}</dd>
							</>
						) : null}

						{duration ? (
							<>
								<dt>{step.status === "in_progress" ? t("plans.detail.runningFor") : t("plans.detail.duration")}</dt>
								<dd style={step.status === "in_progress" ? { color: "var(--plans-working-text)" } : undefined}>
									{duration}
								</dd>
							</>
						) : null}

						{plan.source === "crew" && step.nextOwner && step.owner ? (
							<>
								<dt>{t("plans.detail.next")}</dt>
								<dd>
									<span className="inline-flex overflow-hidden rounded-full" style={{ width: 16, height: 16 }}>
										<CrewFace member={{ look: step.nextOwner.look ?? "violet.conductor" }} size="xs" />
									</span>
									<span>{t("plans.detail.nextAfter", { next: step.nextOwner.name, owner: step.owner.name })}</span>
								</dd>
							</>
						) : null}

						{plan.source !== "crew" && step.addedAtRevision > 0 ? (
							<>
								<dt>{t("plans.detail.inThePlan")}</dt>
								<dd>{t("plans.detail.sinceRevision", { revision: step.addedAtRevision })}</dd>
							</>
						) : null}
					</dl>
				</>
			) : (
				<div className="plans-detail-cap">{t("plans.detail.pickStep")}</div>
			)}

			{plan.source === "crew" && plan.roomNote ? (
				<>
					<div className="plans-sec-head">
						<span>{t("plans.detail.fromRoom")}</span>
					</div>
					<div className="plans-note flex gap-2">
						<span className="inline-flex shrink-0 overflow-hidden rounded-full mt-0.5" style={{ width: 16, height: 16 }}>
							<CrewFace member={{ look: plan.roomNote.author.look ?? "violet.conductor" }} size="xs" />
						</span>
						<span>{plan.roomNote.text}</span>
					</div>
				</>
			) : null}

			{plan.source !== "crew" && (step?.note || plan.explanation) ? (
				<>
					<div className="plans-sec-head">
						<span>{t("plans.detail.agentNote")}</span>
					</div>
					<div className="plans-note">{step?.note || plan.explanation}</div>
				</>
			) : null}

			{plan.source === "session" && plan.revisions && plan.revisions.length > 0 ? (
				<>
					<div className="plans-sec-head">
						<span>{t("plans.detail.planRevisions")}</span>
						<span className="plans-num">{plan.revisions.length}</span>
					</div>
					<div className="plans-rev-list">
						{plan.revisions.map((rev, idx) => (
							<div key={rev.revision} className="plans-rev-row">
								<span className="plans-rev-n">{t("plans.detail.revLabel", { revision: rev.revision })}</span>
								{revisionDescription(rev, idx, t)}
								<span className="plans-rev-w">{formatClockHHMM(rev.recordedAt)}</span>
							</div>
						))}
					</div>
				</>
			) : null}

			{plan.source === "session" && plan.projectId && plan.sessionId ? (
				<div className="plans-acts">
					{onOpenSession ? (
						<button
							type="button"
							className="plans-btn"
							data-variant="accent"
							data-testid="plans-open-session"
							onClick={() => onOpenSession(plan.projectId ?? "", plan.sessionId ?? "")}
						>
							<MessageSquare aria-hidden="true" size={13} strokeWidth={2.4} />
							<span>{t("plans.action.openSession")}</span>
						</button>
					) : null}
					{onOpenBoard ? (
						<button
							type="button"
							className="plans-btn"
							data-testid="plans-open-board"
							onClick={() => onOpenBoard(plan.projectId ?? "")}
						>
							<Columns3 aria-hidden="true" size={13} strokeWidth={2.4} />
							<span>{t("plans.action.board")}</span>
						</button>
					) : null}
				</div>
			) : null}

			{plan.source === "crew" && plan.projectId && plan.jobId ? (
				<div className="plans-acts">
					{onOpenRoom ? (
						<button
							type="button"
							className="plans-btn"
							data-variant="accent"
							data-testid="plans-open-room"
							onClick={() => onOpenRoom(plan.projectId ?? "", plan.jobId ?? "")}
						>
							<Users aria-hidden="true" size={13} strokeWidth={2.4} />
							<span>{t("plans.action.openRoom")}</span>
						</button>
					) : null}
					{onOpenStudio ? (
						<button
							type="button"
							className="plans-btn"
							data-testid="plans-open-studio"
							onClick={() => onOpenStudio(plan.projectId ?? "")}
						>
							<Clapperboard aria-hidden="true" size={13} strokeWidth={2.4} />
							<span>{t("plans.action.studio")}</span>
						</button>
					) : null}
				</div>
			) : null}
		</aside>
	);
}
