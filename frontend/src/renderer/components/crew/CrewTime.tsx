// Fork addition (Crew). A crew message's time, moved on once a minute.
import { formatTimeCompact, useClockNowMs } from "../../lib/format-time";
import { cn } from "../../lib/utils";

export function CrewTime({ at, className }: { at: string; className?: string }) {
	const now = useClockNowMs(true, 60_000);
	return <time className={cn("text-xs text-passive", className)} dateTime={at}>{formatTimeCompact(at, { now })}</time>;
}

export const CORNER_TIME_CLASS = "ml-auto shrink-0 text-caption tabular-nums text-passive";

export function CrewCornerTime({ at }: { at: string }) {
	return <CrewTime at={at} className={CORNER_TIME_CLASS} />;
}
