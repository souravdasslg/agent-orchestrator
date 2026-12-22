// Fork addition (Plans). Shared icons, status glyphs, source pills, mini bar,
// memoized live-duration leaves, and shared clock hook built on app-icons and SessionMarkerGlyph.

import type { TFunction } from "i18next";
import { memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Bot, Check, FileText, Pause, Pencil, Terminal, Users } from "../app-icons";
import { SESSION_MARKER_ICONS, SessionActivityGlyph } from "../SessionMarkerGlyph";
import { useClockNowMs } from "../../lib/format-time";
import { formatPlanDurationMs } from "../../lib/plans/plans-duration";
import type { PlanSource, PlanState, PlanStepStatus, PlanSummary, PlanTimedStep } from "../../lib/plans/plans-types";
import { CrewFace } from "../crew/CrewFace";
import { cn } from "../../lib/utils";

/** Shared module-level 1s clock (pauses automatically when hidden or disabled). */
export function useVisibleNowMs(enabled: boolean): number {
	return useClockNowMs(enabled, 1_000);
}

/**
 * Isolated memoized leaf for one step's elapsed duration. Parses ISO timestamps
 * once via useMemo and ticks on the 1s clock ONLY when the step is still running
 * (startedAt present and endedAt absent) and no static nowMs override was passed.
 */
export const LiveStepDuration = memo(function LiveStepDuration({
	startedAt,
	endedAt,
	nowMs,
	format,
	className,
}: {
	startedAt?: string | null;
	endedAt?: string | null;
	nowMs?: number;
	format?: (duration: string) => string;
	className?: string;
}) {
	const startMs = useMemo(() => (startedAt ? Date.parse(startedAt) : Number.NaN), [startedAt]);
	const endMs = useMemo(() => (endedAt ? Date.parse(endedAt) : Number.NaN), [endedAt]);
	const live = Number.isFinite(startMs) && !endedAt && nowMs === undefined;
	const tickNow = useClockNowMs(live, 1_000);
	if (!Number.isFinite(startMs)) return null;

	let text = "";
	if (endedAt) {
		if (!Number.isFinite(endMs)) return null;
		text = endMs <= startMs ? "—" : formatPlanDurationMs(endMs - startMs);
	} else {
		const cur = nowMs ?? tickNow;
		text = formatPlanDurationMs(Math.max(0, cur - startMs));
	}
	if (!text) return null;
	return <span className={className}>{format ? format(text) : text}</span>;
});

/**
 * Isolated memoized leaf for a plan's total elapsed time. Pre-parses step
 * timestamps once and subscribes to the 1s clock ONLY if a step is in progress.
 */
export const LivePlanElapsed = memo(function LivePlanElapsed({
	steps,
	nowMs,
	className = "plans-num",
	prefix,
}: {
	steps?: readonly PlanTimedStep[];
	nowMs?: number;
	className?: string;
	prefix?: string;
}) {
	const parsed = useMemo(() => {
		let fixedSec = 0;
		const runningStarts: number[] = [];
		for (const s of steps ?? []) {
			if (s.dropped || s.status === "pending" || !s.startedAt) continue;
			const st = Date.parse(s.startedAt);
			if (!Number.isFinite(st)) continue;
			if (s.endedAt) {
				const en = Date.parse(s.endedAt);
				if (Number.isFinite(en) && en > st) {
					fixedSec += Math.max(1, Math.floor((en - st) / 1000));
				}
			} else {
				runningStarts.push(st);
			}
		}
		return { fixedSec, runningStarts };
	}, [steps]);

	const live = parsed.runningStarts.length > 0 && nowMs === undefined;
	const tickNow = useClockNowMs(live, 1_000);
	const cur = nowMs ?? tickNow;

	let totalSec = parsed.fixedSec;
	for (const st of parsed.runningStarts) {
		if (cur > st) {
			totalSec += Math.max(1, Math.floor((cur - st) / 1000));
		}
	}
	if (totalSec <= 0) return null;
	const formatted = formatPlanDurationMs(totalSec * 1000);
	return (
		<>
			{prefix}
			<span className={className}>{formatted}</span>
		</>
	);
});

export function PlanSpinner({ size = 14 }: { size?: number; strokeWidth?: number }) {
	return (
		<span
			className="inline-flex shrink-0 items-center justify-center"
			style={{ width: size, height: size }}
			aria-hidden="true"
		>
			<SessionActivityGlyph state="working" />
		</span>
	);
}

export function PlanDoneCircle({ size = "md" }: { size?: "sm" | "md" }) {
	const iconSize = size === "sm" ? 9 : 11;
	return (
		<span className="plans-done-circle" data-size={size} aria-hidden="true">
			<Check size={iconSize} strokeWidth={2.8} />
		</span>
	);
}

/** Shared step status marker used by chains, task flowcharts, and plan lanes. */
export function PlanStepMark({
	status,
	size = "md",
	next = false,
	paused = false,
}: {
	status: PlanStepStatus;
	size?: "sm" | "md";
	next?: boolean;
	paused?: boolean;
}) {
	if (status === "completed") return <PlanDoneCircle size={size} />;
	if (status === "in_progress" && paused) return <Pause aria-hidden="true" className={cn("shrink-0 text-muted-foreground", size === "sm" ? "size-icon-sm" : "size-icon-lg")} />;
	if (status === "in_progress") return <PlanSpinner size={size === "sm" ? 14 : 18} />;
	if (next) return <span className="plans-next-ring" aria-hidden="true" />;
	return <span className="plans-pending-ring" data-size={size === "sm" ? "sm" : undefined} aria-hidden="true" />;
}

/** Shared single crew face wrapper with default conductor look fallback. */
export function PlanFace({ look, size = "sm", className }: { look?: string; size?: "xs" | "sm" | "md"; className?: string }) {
	return (
		<span className={className ?? "inline-flex shrink-0 overflow-hidden rounded-full"} aria-hidden="true">
			<CrewFace member={{ look: look ?? "violet.conductor" }} size={size} />
		</span>
	);
}

export function PlanStateGlyph({ source, state, total }: { source: PlanSource; state: PlanState; total?: number }) {
	if (state === "waiting" || (state === "idle" && source === "session" && (total ?? 0) > 0)) {
		const { Icon: InputIcon, tone } = SESSION_MARKER_ICONS.input;
		return <InputIcon aria-hidden="true" className={`size-3.5 shrink-0 ${tone}`} />;
	}
	if (state === "finished") {
		return <Check aria-hidden="true" size={14} strokeWidth={2.4} style={{ color: "var(--plans-text-muted)" }} />;
	}
	if (source === "claude_plan") {
		return <Terminal aria-hidden="true" size={14} strokeWidth={2.4} style={{ color: "var(--plans-working)" }} />;
	}
	if (state === "running") {
		return <PlanSpinner size={14} />;
	}
	return <span className="plans-pending-ring" data-size="sm" aria-hidden="true" />;
}

export function PlanMiniBar({ states, className }: { states?: PlanStepStatus[]; className?: string }) {
	if (!states || states.length === 0) return null;
	return (
		<div className={className ? `plans-mini ${className}` : "plans-mini"} aria-hidden="true">
			{states.map((st, idx) => (
				<i key={idx} className="plans-mini-seg" data-status={st} />
			))}
		</div>
	);
}

export function sourceLabel(source: PlanSource, harness: string | undefined, t: TFunction): string {
	if (source === "crew") return t("plans.source.crew");
	if (source === "claude_plan" || source === "claude_tasks") return t("plans.source.claudeCode");
	if (harness?.toLowerCase().includes("codex")) return t("plans.source.codex");
	if (harness?.toLowerCase().includes("claude")) return t("plans.source.claude");
	return harness || t("plans.source.agent");
}

export function planDisplayTitle(
	plan: Pick<PlanSummary, "source" | "title" | "projectName" | "harness" | "total">,
	t: TFunction,
): string {
	const raw = plan.title?.trim() ?? "";
	if (plan.source === "claude_tasks") {
		if (!raw) {
			return plan.total > 0
				? t("plans.tasks.untitledWithCount", { count: plan.total })
				: t("plans.source.claudeCode");
		}
		if (plan.projectName && raw === plan.projectName.trim() && plan.total > 0) {
			return t("plans.tasks.titleWithCount", { project: raw, count: plan.total });
		}
		return raw;
	}
	return raw || sourceLabel(plan.source, plan.harness, t);
}

export function PlanSourcePill({ source, harness }: { source: PlanSource; harness?: string }) {
	const { t } = useTranslation();
	const label = sourceLabel(source, harness, t);
	const icon =
		source === "crew" ? (
			<Users aria-hidden="true" size={12} strokeWidth={2.4} />
		) : source === "claude_plan" || source === "claude_tasks" ? (
			<Terminal aria-hidden="true" size={12} strokeWidth={2.4} />
		) : (
			<Bot aria-hidden="true" size={12} strokeWidth={2.4} />
		);

	return (
		<span className="plans-src-pill">
			{icon}
			<span>{label}</span>
		</span>
	);
}

export function PlanFaces({ faces, size = 14, max = 4 }: { faces?: PlanSummary["faces"]; size?: number; max?: number }) {
	if (!faces || faces.length === 0) return null;
	const faceSize = size >= 20 ? "sm" : "xs";
	return (
		<span className="inline-flex shrink-0 items-center" aria-hidden="true">
			{faces.slice(0, max).map((f, i) => (
				<span
					key={f.id}
					className="inline-flex rounded-full overflow-hidden"
					style={{
						width: size,
						height: size,
						marginLeft: i > 0 ? -5 : 0,
						boxShadow: "0 0 0 1.5px var(--plans-bg)",
					}}
				>
					<PlanFace look={f.look} size={faceSize} />
				</span>
			))}
		</span>
	);
}

export function PlanMetaIcon({ source }: { source: PlanSource }) {
	if (source === "claude_plan") {
		return <FileText aria-hidden="true" size={12} strokeWidth={2.4} style={{ color: "var(--plans-text-faint)" }} />;
	}
	if (source === "claude_tasks") {
		return <Terminal aria-hidden="true" size={12} strokeWidth={2.4} style={{ color: "var(--plans-text-faint)" }} />;
	}
	return <Bot aria-hidden="true" size={12} strokeWidth={2.4} style={{ color: "var(--plans-text-faint)" }} />;
}

export function PlanPenIcon({ size = 12 }: { size?: number }) {
	return <Pencil aria-hidden="true" size={size} strokeWidth={2.4} style={{ color: "var(--plans-waiting)" }} />;
}
