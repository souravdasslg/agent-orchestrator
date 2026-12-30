// Fork addition (Team). The team's activity in plain words and local times.
import type { TFunction } from "i18next";
import type { Doing, TeamActivity } from "../../lib/team/team-events";
import type { Presence, Teammate } from "../../lib/team/team-memory";

export const doingWord = (doing: Doing, t: TFunction): string => t(`team.doing.${doing}`);

export const presenceWord = (presence: Presence, t: TFunction): string => t(`team.presence.${presence}`);

/** One step, in a word or two. */
export const stepWord = ({ state, doing }: TeamActivity, t: TFunction): string => (state === "waiting" ? presenceWord("waiting", t) : doingWord(doing, t));

export const nameOf = ({ you, name }: { you: boolean; name: string }, t: TFunction): string => (you ? t("team.you") : name);

const DAY = 86_400_000;

/** "09:45", or "28 Dec" once it is more than a day ago. */
export function clockTime(at: number, locale: string, { seconds = false, now = Date.now() } = {}): string {
	const parts: Intl.DateTimeFormatOptions = now - at >= DAY ? { day: "numeric", month: "short" } : { hour: "2-digit", minute: "2-digit", hourCycle: "h23", ...(seconds && { second: "2-digit" }) };
	return new Intl.DateTimeFormat(locale, parts).format(at);
}

/** "4s", "6m", "3h", "2d". */
export function shortAge(ms: number): string {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	if (seconds < 60) return `${seconds}s`;
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
	return ms < DAY ? `${Math.floor(seconds / 3600)}h` : `${Math.floor(ms / DAY)}d`;
}

/** What a teammate is doing, in one line. */
export function saysNow({ presence, last }: Teammate, now: number, t: TFunction): string {
	switch (presence) {
		case "working":
			return doingWord(last.doing, t);
		case "waiting":
			return presenceWord(presence, t);
		case "paused":
			return t("team.pausedFor", { time: shortAge(now - last.at) });
		case "quiet":
			return t("team.quietFor", { time: shortAge(now - last.at) });
	}
}
