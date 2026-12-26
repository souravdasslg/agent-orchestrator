// Fork addition (Crew). What a crew job needs from the user right now, for every screen that shows one.
import type { CrewJob, CrewSeatState } from "../../types/crew";
import { getSessionRowIndicator } from "../session-presentation";
import { isCrewSeatWaitingForInput } from "../shell/needs-you";
import { type CrewSeatActivity, isOpenJob, seatLastActivityAt } from "./crew-jobs";

export interface CrewRunFacts {
	/** Set once the agents have used up their messages to each other. */
	budget?: { used: number; limit: number; blocked: readonly string[] };
	paused: boolean;
	/** Sessions of members that stopped on a failure and can be resumed. */
	stoppedSessionIds: string[];
	/** Members whose turn waits for the pen, queued turns first. */
	waitingForPen: string[];
	/** Members waiting for the user's answer. */
	asking: string[];
	working: CrewSeatActivity[];
	/** At work on paper, but nobody is doing anything and nothing above explains why. */
	idle: boolean;
	lastActivityAt?: string;
}

function newestActivity(activity: readonly CrewSeatActivity[]): string | undefined {
	let newestMs = 0;
	let newest: string | undefined;
	for (const { seat, live } of activity) {
		const at = seat.standby ? undefined : seatLastActivityAt(seat, live);
		const ms = at ? Date.parse(at) : Number.NaN;
		if (ms > newestMs) {
			newestMs = ms;
			newest = at;
		}
	}
	return newest;
}

export function crewRunFacts(job: CrewJob, activity: readonly CrewSeatActivity[]): CrewRunFacts {
	const open = isOpenJob(job);
	const used = job.agentMsgCount ?? 0;
	const limit = job.agentMsgBudget ?? 0;
	const blocked = job.budgetBlocked ?? [];
	const budget = open && ((limit > 0 && used >= limit) || blocked.length > 0) ? { used, limit, blocked } : undefined;
	const paused = open && Boolean(job.pausedAt);
	const stoppedSessionIds = open ? job.seats.flatMap((seat) => (!seat.standby && seat.state === "failed" && seat.sessionId ? [seat.sessionId] : [])) : [];
	const queued = (job.penQueue ?? []).map((item) => item.memberId);
	const waitingForPen = open
		? [...queued, ...job.seats.flatMap((seat) => (seat.waiting?.kind === "pen" && !queued.includes(seat.memberId) ? [seat.memberId] : []))]
		: [];
	const asking = open ? job.seats.filter((seat) => isCrewSeatWaitingForInput(job, seat)).map((seat) => seat.memberId) : [];
	const working = job.phase === "planning" || job.phase === "running" ? activity.filter((item) => item.working && !item.seat.standby) : [];
	return {
		budget,
		paused,
		stoppedSessionIds,
		waitingForPen,
		asking,
		working,
		idle: job.phase === "running" && !paused && !budget && asking.length === 0 && stoppedSessionIds.length === 0 && working.length === 0,
		lastActivityAt: newestActivity(activity),
	};
}

/** A member's mark on every crew screen. `next` waits for the pen, `off` has not been called in: neither needs the user. */
export type CrewMark = CrewSeatState | "paused" | "next" | "off";

export function crewSeatMark({ seat, working, run }: CrewSeatActivity): CrewMark {
	if (seat.standby) return "off";
	if (working && run !== "closed") return "working";
	if (seat.waiting?.kind === "pen") return "next";
	const resting = seat.state === "working" || seat.waiting?.kind === "start";
	const state = resting ? "idle" : seat.state;
	return run === "paused" && state === "idle" ? "paused" : state;
}

export type CrewMemberState = "editing" | "input" | "working" | "next" | "done" | "standby" | "failed" | "paused" | "idle";

/**
 * A member's state in the sidebar tree, above their own chat and on the crew session's faces.
 * Unlike crewSeatMark it asks the live session, where there is one, who waits for the user and who stopped.
 */
export function crewMemberState({ seat, live, working, run, editing }: CrewSeatActivity): CrewMemberState {
	const open = run !== "closed";
	if (open && (live ? getSessionRowIndicator(live) === "input" : seat.waiting?.kind === "input")) return "input";
	if (editing) return "editing";
	if (open && working) return "working";
	if (seat.standby) return "standby";
	if (open && seat.waiting?.kind === "pen") return "next";
	if (seat.state === "done") return "done";
	if (live ? live.status === "exited" || live.isTerminated === true : seat.state === "failed") return "failed";
	return run === "paused" ? "paused" : "idle";
}

export type CrewNextStep = "approve" | "answer" | "budget" | "resume" | "restart" | "continue" | "planning" | "working" | "closed";

/** The one thing to show first: what only the user can do, then what has stopped, then what is going on. */
export function crewNextStep(job: Pick<CrewJob, "phase">, facts: CrewRunFacts): CrewNextStep {
	if (!isOpenJob(job)) return "closed";
	if (job.phase === "awaiting_approval") return "approve";
	if (facts.asking.length > 0) return "answer";
	if (facts.budget) return "budget";
	if (facts.paused) return "resume";
	if (facts.stoppedSessionIds.length > 0) return "restart";
	if (facts.idle) return "continue";
	return job.phase === "planning" ? "planning" : "working";
}
