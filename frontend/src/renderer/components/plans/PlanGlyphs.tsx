// Fork addition (Plans). Shared icons, status glyphs, source pills, mini bar,
// and visibility-aware 1-second live clock hook.

import type { TFunction } from "i18next";
import { useEffect, useState } from "react";
import { Bot, Check, FileText, LoaderCircle, Pencil, Terminal, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { PlanSource, PlanState, PlanStepStatus, PlanSummary } from "../../lib/plans/plans-types";
import { CrewFace } from "../crew/CrewFace";

/** Ticks once per second ONLY while enabled and the page is visible. */
export function useVisibleNowMs(enabled: boolean): number {
	const [nowMs, setNowMs] = useState(() => Date.now());

	useEffect(() => {
		if (!enabled) return;
		const tick = () => {
			if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
			setNowMs(Date.now());
		};
		const id = window.setInterval(tick, 1000);
		const onVis = () => {
			if (document.visibilityState === "visible") setNowMs(Date.now());
		};
		document.addEventListener("visibilitychange", onVis);
		return () => {
			window.clearInterval(id);
			document.removeEventListener("visibilitychange", onVis);
		};
	}, [enabled]);

	return nowMs;
}

export function PlanSpinner({ size = 14, strokeWidth = 2.4 }: { size?: number; strokeWidth?: number }) {
	return (
		<LoaderCircle
			aria-hidden="true"
			size={size}
			strokeWidth={strokeWidth}
			className="plans-spin shrink-0"
			style={{ color: "var(--plans-working)" }}
		/>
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

export function PlanStateGlyph({ source, state, total }: { source: PlanSource; state: PlanState; total?: number }) {
	if (state === "waiting" || (state === "idle" && source === "session" && (total ?? 0) > 0)) {
		return (
			<span className="plans-qm" aria-hidden="true">
				?
			</span>
		);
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
					<CrewFace member={{ look: f.look ?? "violet.conductor" }} size={faceSize} />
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
