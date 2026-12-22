// Fork addition (Plans). Compact duration and clock formatters delegating
// shared duration/age formatting to lib/format-time.ts while keeping the
// "2m 05s" board format.

import { formatDurationCompact, formatTimeTerse } from "../format-time";
import type { PlanSummary, PlanTimedStep } from "./plans-types";

/** When a plan's clocks stopped: at the pause, or at the end of a plan that finished with a step left open. */
export function planStoppedAt(plan: Pick<PlanSummary, "state" | "updatedAt"> | undefined, pausedAt?: string): string | undefined {
	return pausedAt ?? (plan?.state === "finished" ? (plan.updatedAt ?? undefined) : undefined);
}

export function planElapsedMs(steps: readonly PlanTimedStep[] | undefined, nowMs: number): number {
	if (!steps || steps.length === 0) return 0;
	let totalSec = 0;
	for (const s of steps) {
		if (s.dropped || s.status === "pending") continue;
		totalSec += stepDurationSeconds(s.startedAt, s.endedAt, nowMs);
	}
	return totalSec * 1000;
}

export function formatPlanDurationMs(ms: number): string {
	if (!Number.isFinite(ms) || ms < 0) return "—";
	return formatDurationCompact(ms);
}

export function formatStepDuration(
	startedAt?: string | null,
	endedAt?: string | null,
	nowMs = Date.now(),
): string {
	if (!startedAt) return "";
	const start = Date.parse(startedAt);
	if (!Number.isFinite(start)) return "";
	if (endedAt) {
		const end = Date.parse(endedAt);
		if (!Number.isFinite(end)) return "";
		// Straight from pending to completed: started and ended at the same revision.
		if (end <= start) return "—";
		return formatPlanDurationMs(end - start);
	}
	return formatPlanDurationMs(Math.max(0, nowMs - start));
}

export function stepDurationSeconds(
	startedAt?: string | null,
	endedAt?: string | null,
	nowMs = Date.now(),
): number {
	if (!startedAt) return 0;
	const start = Date.parse(startedAt);
	if (!Number.isFinite(start)) return 0;
	const end = endedAt ? Date.parse(endedAt) : nowMs;
	if (!Number.isFinite(end) || end <= start) return 0;
	return Math.max(1, Math.floor((end - start) / 1000));
}

export function formatClock(iso?: string | null, withSeconds = false): string {
	if (!iso) return "";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	const hh = String(d.getHours()).padStart(2, "0");
	const mm = String(d.getMinutes()).padStart(2, "0");
	if (!withSeconds) return `${hh}:${mm}`;
	const ss = String(d.getSeconds()).padStart(2, "0");
	return `${hh}:${mm}:${ss}`;
}

export function formatShortAge(iso?: string | null, nowMs = Date.now()): string {
	if (!iso) return "";
	return formatTimeTerse(iso, nowMs);
}
