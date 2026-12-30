// Fork addition (Team). The live stream of a team program, open only while
// something on screen uses it.
import { useCallback, useEffect, useRef, useState } from "react";
import { computeSseRetryDelayMs } from "../sse-backoff";
import { readActivity, readHello, type TeamActivity, type TeamHello } from "./team-events";
import { hear, hearAgain, NOBODY, type TeamMemory } from "./team-memory";

/** Steps are shown together at this pace, so a busy team does not redraw the page for each one. */
const SHOW_MS = 250;
/** The most a program may tell before it says it is ready. */
const MAX_REPLAY = 20_000;

export interface TeamFeed {
	status: "connecting" | "live" | "lost";
	/** When the connection went away. */
	lostAt?: number;
	hello?: TeamHello;
	memory: TeamMemory;
}

const START: TeamFeed = { status: "connecting", memory: NOBODY };

function parsed(event: Event): unknown {
	try {
		return JSON.parse((event as MessageEvent<string>).data);
	} catch {
		return undefined;
	}
}

export function useTeamFeed(eventsUrl: string | undefined): TeamFeed & { tryNow: () => void } {
	const [feed, setFeed] = useState(START);
	const reopen = useRef<() => void>(() => undefined);

	useEffect(() => {
		setFeed(START);
		if (!eventsUrl) return;
		let source: EventSource;
		let failures = 0;
		let retry: number | undefined;
		let show: number | undefined;
		let replay: TeamActivity[] | undefined = [];
		let fresh: TeamActivity[] = [];

		const lost = () => {
			setFeed((current) => (current.status === "lost" ? current : { ...current, status: "lost", lostAt: Date.now() }));
		};
		const open = () => {
			window.clearTimeout(retry);
			source?.close();
			const mine = new EventSource(eventsUrl);
			source = mine;
			mine.addEventListener("open", () => {
				replay = [];
				fresh = [];
			});
			mine.addEventListener("team", (event) => {
				const hello = readHello(parsed(event));
				if (hello) setFeed((current) => ({ ...current, hello }));
			});
			mine.addEventListener("activity", (event) => {
				const activity = readActivity(parsed(event));
				if (!activity) return;
				if (replay) {
					if (replay.length < MAX_REPLAY) replay.push(activity);
					return;
				}
				fresh.push(activity);
				show ??= window.setTimeout(() => {
					show = undefined;
					const heard = fresh;
					fresh = [];
					setFeed((current) => ({ ...current, memory: hear(current.memory, heard, Date.now()) }));
				}, SHOW_MS);
			});
			mine.addEventListener("ready", () => {
				const before = replay ?? [];
				replay = undefined;
				failures = 0;
				setFeed((current) => ({ ...current, status: "live", lostAt: undefined, memory: hearAgain(current.memory, before, Date.now()) }));
			});
			mine.addEventListener("error", () => {
				if (source !== mine) return;
				lost();
				// The browser connects again by itself unless it was turned away.
				if (mine.readyState !== EventSource.CLOSED) return;
				failures += 1;
				retry = window.setTimeout(open, computeSseRetryDelayMs(failures));
			});
		};
		reopen.current = open;
		open();
		return () => {
			reopen.current = () => undefined;
			window.clearTimeout(retry);
			window.clearTimeout(show);
			source.close();
		};
	}, [eventsUrl]);

	return { ...feed, tryNow: useCallback(() => reopen.current(), []) };
}
