// Fork addition (Plans). Compact duration and clock formatters matching the
// Plans boards (e.g. "48s", "2m 10s", "1h 12m", "—", "14:25", "14:30:23").

export function formatPlanDurationMs(ms: number): string {
	if (!Number.isFinite(ms) || ms < 0) return "—";
	const totalSec = Math.floor(ms / 1000);
	if (totalSec < 60) return `${totalSec}s`;
	const hours = Math.floor(totalSec / 3600);
	const mins = Math.floor((totalSec % 3600) / 60);
	const secs = totalSec % 60;
	if (hours > 0) {
		return mins > 0 ? `${hours}h ${String(mins).padStart(2, "0")}m` : `${hours}h`;
	}
	return `${mins}m ${String(secs).padStart(2, "0")}s`;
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

export function formatClockHHMM(iso?: string | null): string {
	if (!iso) return "";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	const hh = String(d.getHours()).padStart(2, "0");
	const mm = String(d.getMinutes()).padStart(2, "0");
	return `${hh}:${mm}`;
}

export function formatClockHHMMSS(iso?: string | null): string {
	if (!iso) return "";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	const hh = String(d.getHours()).padStart(2, "0");
	const mm = String(d.getMinutes()).padStart(2, "0");
	const ss = String(d.getSeconds()).padStart(2, "0");
	return `${hh}:${mm}:${ss}`;
}

export function formatShortAge(iso?: string | null, nowMs = Date.now()): string {
	if (!iso) return "";
	const ts = Date.parse(iso);
	if (!Number.isFinite(ts)) return "";
	const sec = Math.max(0, Math.floor((nowMs - ts) / 1000));
	if (sec < 60) return `${sec}s`;
	const min = Math.floor(sec / 60);
	if (min < 60) return `${min}m`;
	const hr = Math.floor(min / 60);
	if (hr < 24) return `${hr}h`;
	const days = Math.floor(hr / 24);
	return `${days}d`;
}
