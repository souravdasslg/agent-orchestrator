// Fork addition (Specs): what a "write the specs from the code" run has done so far, built up from its events.

export type SpecRunWait = "you" | "limit";

export type SpecRunEvent = { at: number } & (
	| { type: "started"; filesFound: number }
	| { type: "agentJoined"; agentId: string; name: string }
	/** The agent is blocked. `until` is when it goes on, on the run's clock, if that is known. */
	| { type: "agentWaiting"; agentId: string; reason: SpecRunWait; until?: number }
	| { type: "agentResumed"; agentId: string }
	| { type: "agentLost"; agentId: string }
	/** An agent opened a file. `lines` is the part it is reading, empty while nothing has come back yet. */
	| { type: "fileRead"; agentId: string; path: string; lines: readonly string[] }
	| { type: "fileSkipped"; agentId: string; path: string }
	| { type: "featureFound"; featureId: string; title: string }
	/** Also starts a feature over: its text so far is dropped. */
	| { type: "writingStarted"; featureId: string; agentId: string; sources: readonly string[] }
	/** More text of the feature. A line break starts the next sentence or rule. */
	| { type: "textWritten"; featureId: string; text: string }
	| { type: "featureWritten"; featureId: string; rules: number }
	| { type: "featureFailed"; featureId: string }
	/** Totals for the whole run. `costUsd` is null when the agent does not report a price. */
	| { type: "usage"; tokens: number; costUsd: number | null }
	/** The app lost touch with the run, or has it back. The run itself may well go on. */
	| { type: "connection"; lost: boolean }
	/** A run that had ended goes on; everything so far stays. */
	| { type: "resumed" }
	| { type: "finished" }
	| { type: "stopped" }
	| { type: "failed"; message: string }
);

export type SpecRunPhase = "running" | "finished" | "stopped" | "failed";

export interface SpecRunReading {
	path: string;
	lines: readonly string[];
	/** Goes up with every file opened, so opening the same file twice still counts. */
	seq: number;
}

export interface SpecRunAgent {
	id: string;
	name: string;
	reading?: SpecRunReading;
	writing?: string;
	waiting?: { reason: SpecRunWait; until?: number };
	lost?: boolean;
	dropped?: string;
	lastAt: number;
}

export interface SpecRunFeature {
	id: string;
	title: string;
	state: "found" | "writing" | "written" | "failed";
	text: string;
	rules: number;
	sources: readonly string[];
	agentId?: string;
}

export interface SpecRunState {
	phase: SpecRunPhase;
	filesFound: number;
	agents: readonly SpecRunAgent[];
	files: readonly string[];
	skipped: readonly string[];
	features: readonly SpecRunFeature[];
	tokens: number;
	costUsd: number | null;
	offline: boolean;
	startedAt: number;
	lastAt: number;
	error?: string;
}

export const EMPTY_SPEC_RUN: SpecRunState = {
	phase: "running",
	filesFound: 0,
	agents: [],
	files: [],
	skipped: [],
	features: [],
	tokens: 0,
	costUsd: null,
	offline: false,
	startedAt: 0,
	lastAt: 0,
};

const patch = <T extends { id: string }>(items: readonly T[], id: string, change: (item: T) => T): readonly T[] =>
	items.map((item) => (item.id === id ? change(item) : item));

const without = (paths: readonly string[], path: string) => (paths.includes(path) ? paths.filter((p) => p !== path) : paths);
const withPath = (paths: readonly string[], path: string) => (paths.includes(path) ? paths : [...paths, path]);

function apply(state: SpecRunState, event: SpecRunEvent): SpecRunState {
	const working = (id: string | undefined, change: (agent: SpecRunAgent) => SpecRunAgent = (a) => a) =>
		id === undefined ? state.agents : patch(state.agents, id, (a) => ({ ...change(a), waiting: undefined, lost: undefined, dropped: undefined, lastAt: event.at }));
	const ended = (featureId: string) => state.agents.map((a) => (a.writing === featureId ? { ...a, writing: undefined, waiting: undefined, lastAt: event.at } : a));

	switch (event.type) {
		case "started":
			return { ...EMPTY_SPEC_RUN, filesFound: event.filesFound, startedAt: event.at };
		case "agentJoined":
			if (state.agents.some((a) => a.id === event.agentId)) return state;
			return { ...state, agents: [...state.agents, { id: event.agentId, name: event.name, lastAt: event.at }] };
		case "agentWaiting":
			return { ...state, agents: patch(state.agents, event.agentId, (a) => ({ ...a, waiting: { reason: event.reason, until: event.until }, lastAt: event.at })) };
		case "agentResumed":
			return { ...state, agents: working(event.agentId) };
		case "agentLost":
			return {
				...state,
				agents: patch(state.agents, event.agentId, (a) => ({ ...a, lost: true, dropped: a.writing, waiting: undefined, reading: undefined, writing: undefined, lastAt: event.at })),
				features: state.features.map((f) =>
					f.agentId === event.agentId && f.state === "writing" ? { ...f, state: "found", text: "", agentId: undefined } : f,
				),
			};
		case "fileRead":
			return {
				...state,
				files: withPath(state.files, event.path),
				skipped: without(state.skipped, event.path),
				agents: working(event.agentId, (a) => {
					// The lines of a slow file come later, in a second event for the same opening.
					const same = a.reading?.path === event.path && a.reading.lines.length === 0 && event.lines.length > 0;
					return { ...a, writing: undefined, reading: { path: event.path, lines: event.lines, seq: (a.reading?.seq ?? 0) + (same ? 0 : 1) } };
				}),
			};
		case "fileSkipped":
			return {
				...state,
				files: without(state.files, event.path),
				skipped: withPath(state.skipped, event.path),
				agents: working(event.agentId, (a) => (a.reading?.path === event.path ? { ...a, reading: { ...a.reading, lines: [] } } : a)),
			};
		case "featureFound":
			if (state.features.some((f) => f.id === event.featureId)) return state;
			return {
				...state,
				features: [...state.features, { id: event.featureId, title: event.title, state: "found", text: "", rules: 0, sources: [] }],
			};
		case "writingStarted":
			return {
				...state,
				agents: working(event.agentId, (a) => ({ ...a, writing: event.featureId })),
				features: patch(state.features, event.featureId, (f) => ({
					...f,
					state: "writing",
					text: "",
					agentId: event.agentId,
					sources: event.sources,
				})),
			};
		case "textWritten":
			return {
				...state,
				agents: working(state.features.find((f) => f.id === event.featureId)?.agentId),
				features: patch(state.features, event.featureId, (f) => ({ ...f, text: f.text + event.text })),
			};
		case "featureWritten":
			return {
				...state,
				agents: ended(event.featureId),
				features: patch(state.features, event.featureId, (f) => ({ ...f, state: "written", rules: event.rules })),
			};
		case "featureFailed":
			return { ...state, agents: ended(event.featureId), features: patch(state.features, event.featureId, (f) => ({ ...f, state: "failed" })) };
		case "usage":
			return { ...state, tokens: event.tokens, costUsd: event.costUsd };
		case "connection":
			return { ...state, offline: event.lost };
		case "resumed":
			return { ...state, phase: "running", error: undefined, startedAt: state.startedAt + (event.at - state.lastAt) };
		case "finished":
		case "stopped":
			return { ...state, phase: event.type, offline: false };
		case "failed":
			return { ...state, phase: "failed", offline: false, error: event.message };
	}
}

/** The run after one more event. Once a run has ended only `started` and `resumed` change it. */
export function applySpecRunEvent(state: SpecRunState, event: SpecRunEvent): SpecRunState {
	if (state.phase !== "running" && event.type !== "started" && event.type !== "resumed") return state;
	return { ...apply(state, event), lastAt: event.type === "started" ? event.at : Math.max(state.lastAt, event.at) };
}

export const isWorking = (agent: SpecRunAgent) => !agent.waiting && !agent.lost;

/** The writing of this feature is held up. */
export const featurePaused = (run: SpecRunState, feature: SpecRunFeature) =>
	run.offline || Boolean(run.agents.find((a) => a.id === feature.agentId)?.waiting);

export const writtenCount = (state: SpecRunState) => state.features.filter((f) => f.state === "written").length;

export type SpecRunNote =
	| { kind: "offline"; since: number }
	| { kind: "you"; agent: SpecRunAgent }
	/** Agents share one account, so their limit is one notice, timed by the first of them. */
	| { kind: "limit"; agent: SpecRunAgent; agents: readonly SpecRunAgent[]; until?: number }
	| { kind: "lost"; agent: SpecRunAgent }
	| { kind: "quiet"; agent: SpecRunAgent; since: number };

/** An agent may think for a while; after this long without a sign the page says so. */
export const QUIET_AFTER = 20_000;
const LOST_FOR = 12_000;

export function specRunNotes(run: SpecRunState, now: number): SpecRunNote[] {
	if (run.phase !== "running") return [];
	if (run.offline) return [{ kind: "offline", since: run.lastAt }];
	const notes: SpecRunNote[] = [];
	for (const agent of run.agents) if (agent.waiting?.reason === "you") notes.push({ kind: "you", agent });
	const limited = run.agents.filter((a) => a.waiting?.reason === "limit");
	if (limited[0]) notes.push({ kind: "limit", agent: limited[0], agents: limited, until: limited[0].waiting?.until });
	for (const agent of run.agents) {
		if (!agent.lost) continue;
		const open = agent.dropped ? run.features.some((f) => f.id === agent.dropped && f.state === "found") : now - agent.lastAt < LOST_FOR;
		if (open) notes.push({ kind: "lost", agent });
	}
	for (const agent of run.agents) {
		if (isWorking(agent) && (agent.reading || agent.writing) && now - agent.lastAt >= QUIET_AFTER) notes.push({ kind: "quiet", agent, since: agent.lastAt });
	}
	return notes;
}
