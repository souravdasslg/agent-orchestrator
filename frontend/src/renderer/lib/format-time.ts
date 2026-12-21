import { formatTimeCompact as formatPortableTimeCompact } from "@aoagents/product-ui";
import { useCallback, useSyncExternalStore } from "react";
import { appI18n, type MessageKey } from "../i18n";

const DAY_MS = 86_400_000;

/**
 * Formats an elapsed duration in compact tabular form ("48s", "2m 05s", "3h 06m").
 */
export function formatDurationCompact(ms: number): string {
	const totalSec = Math.max(0, Math.floor(ms / 1000));
	if (totalSec < 60) return `${totalSec}s`;
	const totalMin = Math.floor(totalSec / 60);
	const remSec = totalSec % 60;
	if (totalMin < 60) {
		return `${totalMin}m ${String(remSec).padStart(2, "0")}s`;
	}
	const hours = Math.floor(totalMin / 60);
	const remMin = totalMin % 60;
	return `${hours}h ${String(remMin).padStart(2, "0")}m`;
}

// Module-level shared clocks keyed by intervalMs so mounted views share one
// timer per cadence and never spin up per-row intervals.
type SharedClock = {
	now: number;
	listeners: Set<() => void>;
	timer: ReturnType<typeof setInterval> | null;
	onVisibility: (() => void) | null;
};

const sharedClocks = new Map<number, SharedClock>();

function getSharedClock(intervalMs: number): SharedClock {
	let clock = sharedClocks.get(intervalMs);
	if (!clock) {
		clock = { now: Date.now(), listeners: new Set(), timer: null, onVisibility: null };
		sharedClocks.set(intervalMs, clock);
	}
	return clock;
}

function subscribeSharedClock(intervalMs: number, listener: () => void): () => void {
	const clock = getSharedClock(intervalMs);
	clock.listeners.add(listener);
	const tick = () => {
		if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
		clock.now = Date.now();
		for (const fn of clock.listeners) fn();
	};
	if (clock.listeners.size === 1) {
		clock.now = Date.now();
		clock.timer = setInterval(tick, intervalMs);
		if (typeof document !== "undefined") {
			clock.onVisibility = () => {
				if (document.visibilityState === "visible") tick();
			};
			document.addEventListener("visibilitychange", clock.onVisibility);
		}
	}
	return () => {
		clock.listeners.delete(listener);
		if (clock.listeners.size === 0) {
			if (clock.timer) clearInterval(clock.timer);
			clock.timer = null;
			if (clock.onVisibility && typeof document !== "undefined") {
				document.removeEventListener("visibilitychange", clock.onVisibility);
				clock.onVisibility = null;
			}
		}
	};
}

const noopUnsub = () => {};

/**
 * Shared module-level clock read through useSyncExternalStore.
 * Pauses automatically when the document is hidden or enabled is false, and
 * always returns a stable cached snapshot so React never loops.
 */
export function useClockNowMs(enabled: boolean, intervalMs = 1_000): number {
	const subscribe = useCallback(
		(cb: () => void) => (enabled ? subscribeSharedClock(intervalMs, cb) : noopUnsub),
		[enabled, intervalMs],
	);
	const getSnapshot = useCallback(() => getSharedClock(intervalMs).now, [intervalMs]);
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * `longUnits` counts spans past a month in months and years ("3mo ago",
 * "14y ago") instead of days, for dates that can be years old, such as a
 * branch's last commit.
 */
export function formatTimeCompact(
	isoDate: string | null | undefined,
	{ longUnits = false, now = Date.now() }: { longUnits?: boolean; now?: number | Date } = {},
): string {
	if (longUnits && isoDate) {
		const nowMs = now instanceof Date ? now.getTime() : now;
		const days = Math.floor((nowMs - new Date(isoDate).getTime()) / DAY_MS);
		if (days >= 365) return appI18n.t("time.yearsAgo", { n: Math.floor(days / 365) });
		if (days >= 30) return appI18n.t("time.monthsAgo", { n: Math.floor(days / 30) });
	}
	return formatPortableTimeCompact(isoDate, {
		now,
		translate: (key, values) => (values ? appI18n.t(key as MessageKey, values) : appI18n.t(key as MessageKey)),
	});
}

/** Extra-terse relative time for space-constrained navigation rows. */
export function formatTimeTerse(
	isoDate: string | null | undefined,
	now: number | Date = Date.now(),
): string {
	if (!isoDate) return "now";
	const timestamp = new Date(isoDate).getTime();
	if (!Number.isFinite(timestamp)) return "now";
	const nowMs = now instanceof Date ? now.getTime() : now;
	const diffMinutes = Math.floor((nowMs - timestamp) / 60_000);
	if (diffMinutes < 1) return "now";
	if (diffMinutes < 60) return `${diffMinutes}m`;
	const diffHours = Math.floor(diffMinutes / 60);
	if (diffHours < 24) return `${diffHours}h`;
	return `${Math.floor(diffHours / 24)}d`;
}
