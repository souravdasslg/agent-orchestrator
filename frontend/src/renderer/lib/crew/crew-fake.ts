// Fork addition (Crew). A fake crew engine for the browser preview: it seeds a
// crew per project, plays a scripted job after the user approves its plan, and
// answers @mentions. It implements the same CrewClient the daemon will, so the
// screens cannot tell them apart. Nothing here reaches the daemon.
import type {
	CrewAuthor,
	CrewJob,
	CrewMember,
	CrewMessageKind,
	CrewProjectStatus,
	CrewRoomMessage,
	CrewSeat,
	CrewTask,
} from "../../types/crew";
import type { CrewClient } from "./crew-client";
import {
	type CrewScriptBeat,
	DEFAULT_CREW,
	PLAN_ADDS,
	SAMPLE_AGENT_FILES,
	SAMPLE_FIRST_WRITER,
	SAMPLE_JOB_TEXT,
	SAMPLE_JOB_TITLE,
	SAMPLE_PLAN,
	SAMPLE_RUNNING_BEATS,
	SAMPLE_SCRIPT,
	SAMPLE_TASKS,
} from "./crew-fixtures";
import { linksIn, membersCalledBy, mentionsIn } from "./crew-match";

/** What a called member waits on before the plan is approved. */
const STARTS_AFTER_YES = "Starts after your yes";

/** States the preview can jump to, for screenshots and tests. */
export type CrewFakeScenario = "empty" | "awaiting" | "running" | "done";

export interface CrewFake extends CrewClient {
	/** Plays the next beat of every job that is moving. */
	step(count?: number): void;
	/** Replaces every known project's jobs with one sample job in this state. */
	setScenario(scenario: CrewFakeScenario): void;
	/** Stops the timer. */
	dispose(): void;
}

export interface CrewFakeOptions {
	/** Plays a beat this often; null plays only on step(). */
	autoAdvanceMs?: number | null;
	storage?: Pick<Storage, "getItem" | "setItem"> | null;
	now?: () => Date;
	/** The state a project's first read seeds. */
	initialScenario?: CrewFakeScenario;
}

interface JobState {
	job: CrewJob;
	messages: CrewRoomMessage[];
	/** The next script beat to play once the job runs. */
	beat: number;
	/** Replies owed to the user's @mentions, played before the next beat. */
	replies: Array<{ memberId: string; text: string }>;
	/** Writers waiting for the pen, oldest first, with what they will do once they hold it. */
	waitingForPen: Array<{ memberId: string; doing?: string }>;
}

type SeatChange = Pick<CrewSeat, "state" | "doing">;

const MEMBERS_KEY = (projectId: string) => `ao.crew.members.${projectId}`;
const OPEN_PHASES = new Set(["planning", "awaiting_approval", "running"]);

export function createCrewFake(options: CrewFakeOptions = {}): CrewFake {
	const now = options.now ?? (() => new Date());
	const storage = options.storage === undefined ? safeLocalStorage() : options.storage;
	const initialScenario = options.initialScenario ?? "awaiting";
	const members = new Map<string, CrewMember[]>();
	const jobs = new Map<string, JobState>();
	const seeded = new Set<string>();
	let nextId = 1;
	const newId = (prefix: string) => `${prefix}-${nextId++}`;
	const stamp = () => now().toISOString();

	function crewFor(projectId: string): CrewMember[] {
		const known = members.get(projectId);
		if (known) return known;
		const saved = readSavedMembers(projectId);
		const crew = saved ?? DEFAULT_CREW.map((member, position) => ({ ...member, projectId, position }));
		members.set(projectId, crew);
		return crew;
	}

	function readSavedMembers(projectId: string): CrewMember[] | null {
		try {
			const raw = storage?.getItem(MEMBERS_KEY(projectId));
			if (!raw) return null;
			const parsed: unknown = JSON.parse(raw);
			return Array.isArray(parsed) ? (parsed as CrewMember[]) : null;
		} catch {
			return null;
		}
	}

	function seed(projectId: string) {
		if (seeded.has(projectId)) return;
		seeded.add(projectId);
		crewFor(projectId);
		if (initialScenario !== "empty") addSampleJob(projectId, initialScenario);
	}

	function jobsFor(projectId: string): JobState[] {
		seed(projectId);
		return [...jobs.values()].filter((state) => state.job.projectId === projectId);
	}

	function post(state: JobState, author: CrewAuthor, kind: CrewMessageKind, text: string, extra: Partial<CrewRoomMessage> = {}) {
		const sequence = state.job.latestSequence + 1;
		const message: CrewRoomMessage = {
			id: newId("msg"),
			jobId: state.job.id,
			sequence,
			createdAt: stamp(),
			author,
			kind,
			text,
			mentions: [],
			...extra,
		};
		state.messages.push(message);
		state.job.latestSequence = sequence;
		state.job.updatedAt = message.createdAt;
		return message;
	}

	function setSeat(state: JobState, memberId: string, seat: Partial<CrewSeat>) {
		const existing = state.job.seats.find((item) => item.memberId === memberId);
		if (existing) Object.assign(existing, seat);
		else state.job.seats.push({ memberId, state: "idle", ...seat });
		if (seat.state && seat.state !== "working" && seat.doing === undefined) {
			const current = state.job.seats.find((item) => item.memberId === memberId);
			if (current) delete current.doing;
		}
	}

	function nameOf(state: JobState, memberId: string): string {
		return crewFor(state.job.projectId).find((member) => member.id === memberId)?.name ?? memberId;
	}

	function isWriter(state: JobState, memberId: string): boolean {
		return crewFor(state.job.projectId).find((member) => member.id === memberId)?.access === "writes";
	}

	/** A writer starts working only with the pen; while another writer holds it, it waits its turn. */
	function changeSeat(state: JobState, memberId: string, change: SeatChange) {
		if (change.state === "working" && isWriter(state, memberId)) {
			const holder = state.job.pen;
			if (holder && holder !== memberId) {
				if (!state.waitingForPen.some((item) => item.memberId === memberId)) state.waitingForPen.push({ memberId, doing: change.doing });
				setSeat(state, memberId, { state: "idle", doing: `Next, after ${nameOf(state, holder)}` });
				return;
			}
			state.job.pen = memberId;
		}
		setSeat(state, memberId, change);
		if (state.job.pen === memberId && change.state !== "working") releasePen(state);
	}

	function passPen(state: JobState, toId: string) {
		if (!isWriter(state, toId)) {
			releasePen(state);
			return;
		}
		const queued = state.waitingForPen.find((item) => item.memberId === toId);
		state.waitingForPen = state.waitingForPen.filter((item) => item.memberId !== toId);
		state.job.pen = toId;
		const seat = state.job.seats.find((item) => item.memberId === toId);
		setSeat(state, toId, { state: "working", doing: queued?.doing ?? seat?.doing });
	}

	function releasePen(state: JobState) {
		state.job.pen = undefined;
		const next = state.waitingForPen.shift();
		if (!next) return;
		state.job.pen = next.memberId;
		setSeat(state, next.memberId, { state: "working", doing: next.doing });
	}

	function startJob(projectId: string, text: string, title?: string): JobState {
		const crew = crewFor(projectId);
		const captain = crew.find((member) => member.role === "captain");
		const created = stamp();
		const called = membersCalledBy(text, crew);
		const links = linksIn(text);
		const jobTitle = title ?? titleFrom(text);
		const state: JobState = {
			job: {
				id: newId("job"),
				projectId,
				title: jobTitle,
				input: { text, links },
				phase: "planning",
				seats: [],
				tasks: [],
				branch: branchFor(jobTitle),
				latestSequence: 0,
				createdAt: created,
				updatedAt: created,
			},
			messages: [],
			beat: 0,
			replies: [],
			waitingForPen: [],
		};
		jobs.set(state.job.id, state);
		post(state, { kind: "user" }, "post", text);
		const byLink = called.filter((member) => member.callWhen.some((hint) => hint.includes(".") && links.some((link) => link.url.toLowerCase().includes(hint.toLowerCase()))));
		const added = [
			...called.filter((member) => !byLink.includes(member)),
			...crew.filter((member) => (PLAN_ADDS as readonly string[]).includes(member.id) && !called.includes(member)),
		];
		if (captain) {
			setSeat(state, captain.id, { state: "working", doing: "Reading the request" });
			const linkName = links.some((link) => link.kind === "figma") ? "The Figma link" : "The link";
			const parts = [
				byLink.length > 0 ? `${linkName} calls in the ${joinNames(byLink.map((member) => member.name))}` : "",
				added.length > 0 ? `${byLink.length > 0 ? "and " : ""}I'm adding the ${joinNames(added.map((member) => member.name))}` : "",
			].filter(Boolean);
			post(state, { kind: "member", memberId: captain.id }, "post", parts.length > 0 ? `Reading the request. ${parts.join(", ")}.` : "Reading the request.", {
				mentions: [...byLink, ...added].map((member) => member.id),
			});
		}
		for (const member of [...byLink, ...added]) setSeat(state, member.id, { state: "idle", doing: STARTS_AFTER_YES });
		for (const member of crew) {
			if (member.role !== "captain" && !state.job.seats.some((seat) => seat.memberId === member.id)) setSeat(state, member.id, { state: "idle", doing: "Called at the end", standby: true });
		}
		return state;
	}

	function proposePlan(state: JobState) {
		const captain = crewFor(state.job.projectId).find((member) => member.role === "captain");
		state.job.plan = { ...SAMPLE_PLAN, steps: [...SAMPLE_PLAN.steps] };
		state.job.phase = "awaiting_approval";
		if (captain) {
			setSeat(state, captain.id, { state: "waiting", doing: "Waiting for your yes" });
			post(state, { kind: "member", memberId: captain.id }, "plan", SAMPLE_PLAN.summary);
		}
	}

	function approve(state: JobState) {
		if (state.job.phase !== "awaiting_approval" || !state.job.plan) return;
		state.job.plan.approvedAt = stamp();
		state.job.phase = "running";
		post(state, { kind: "user" }, "approval", "You approved the plan");
		const crew = crewFor(state.job.projectId);
		state.job.tasks = SAMPLE_TASKS.filter((task) => crew.some((member) => member.id === task.assignee)).map((task) => ({
			id: `${state.job.id}-${task.key}`,
			jobId: state.job.id,
			title: task.title,
			assigneeId: task.assignee,
			state: "pending",
			updatedAt: stamp(),
		}));
		for (const seat of state.job.seats) if (seat.doing === STARTS_AFTER_YES) delete seat.doing;
		for (const task of state.job.tasks) if (task.assigneeId) setSeat(state, task.assigneeId, { standby: false });
		const captain = crew.find((member) => member.role === "captain");
		if (captain) setSeat(state, captain.id, { state: "working", doing: "Watching the room" });
		if (crew.some((member) => member.id === SAMPLE_FIRST_WRITER && member.access === "writes")) state.job.pen = SAMPLE_FIRST_WRITER;
		// The first writer starts on its own task the moment the user says yes.
		const first = state.job.tasks.find((task) => task.assigneeId === state.job.pen);
		if (first?.assigneeId) {
			first.state = "in_progress";
			setSeat(state, first.assigneeId, { state: "working", doing: first.title });
		}
		// The others show what they will pick up.
		for (const task of state.job.tasks) {
			const seat = state.job.seats.find((item) => item.memberId === task.assigneeId);
			if (seat && seat.doing === undefined) seat.doing = task.title;
		}
	}

	function playBeat(state: JobState, beat: CrewScriptBeat) {
		const crew = crewFor(state.job.projectId);
		if (!crew.some((member) => member.id === beat.from)) return;
		const mentions = (beat.mentions ?? []).filter((id) => crew.some((member) => member.id === id));
		post(state, { kind: "member", memberId: beat.from }, beat.kind, beat.text, {
			mentions,
			...(beat.handoffTo ? { handoff: { toId: beat.handoffTo } } : {}),
		});
		if (beat.handoffTo && crew.some((member) => member.id === beat.handoffTo)) passPen(state, beat.handoffTo);
		for (const [memberId, seat] of Object.entries(beat.seats ?? {})) {
			if (crew.some((member) => member.id === memberId)) changeSeat(state, memberId, seat);
		}
		for (const [key, taskState] of Object.entries(beat.tasks ?? {})) {
			const task = state.job.tasks.find((item) => item.id === `${state.job.id}-${key}`);
			if (task) Object.assign(task, { state: taskState, updatedAt: stamp() } satisfies Partial<CrewTask>);
		}
	}

	function advance(state: JobState) {
		const reply = state.replies.shift();
		if (reply) {
			post(state, { kind: "member", memberId: reply.memberId }, "post", reply.text, { mentions: [] });
			return;
		}
		if (state.job.phase === "planning") {
			proposePlan(state);
			return;
		}
		if (state.job.phase !== "running") return;
		const beat = SAMPLE_SCRIPT[state.beat];
		if (!beat) {
			state.job.phase = "done";
			state.job.updatedAt = stamp();
			return;
		}
		state.beat += 1;
		playBeat(state, beat);
		if (state.beat >= SAMPLE_SCRIPT.length) {
			state.job.phase = "done";
			state.job.pen = undefined;
			state.waitingForPen = [];
			for (const seat of state.job.seats) if (seat.state !== "failed") setSeat(state, seat.memberId, { state: "done", doing: seat.doing });
		}
	}

	function addSampleJob(projectId: string, scenario: Exclude<CrewFakeScenario, "empty">) {
		const state = startJob(projectId, SAMPLE_JOB_TEXT, SAMPLE_JOB_TITLE);
		proposePlan(state);
		if (scenario === "awaiting") return;
		approve(state);
		const beats = scenario === "running" ? SAMPLE_RUNNING_BEATS : SAMPLE_SCRIPT.length;
		for (let index = 0; index < beats; index += 1) advance(state);
	}

	const timer = options.autoAdvanceMs ? setInterval(() => fake.step(), options.autoAdvanceMs) : null;

	const fake: CrewFake = {
		async listMembers(projectId) {
			return clone(crewFor(projectId));
		},
		async saveMembers(projectId, next) {
			const ordered = next.map((member, position) => ({ ...member, projectId, position }));
			members.set(projectId, ordered);
			try {
				storage?.setItem(MEMBERS_KEY(projectId), JSON.stringify(ordered));
			} catch {
				// A full or blocked storage keeps the change for this page only.
			}
			return clone(ordered);
		},
		async listAgentFiles() {
			return clone(SAMPLE_AGENT_FILES);
		},
		async status(projectIds) {
			return projectIds.map((projectId) => statusFor(projectId));
		},
		async listJobs(projectId) {
			return clone(jobsFor(projectId).map((state) => state.job).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
		},
		async getRoom(jobId, afterSequence = 0) {
			const state = jobs.get(jobId);
			if (!state) throw new Error("Unknown crew job");
			return clone(state.messages.filter((message) => message.sequence > afterSequence));
		},
		async createJob(projectId, text) {
			const trimmed = text.trim();
			if (!trimmed) throw new Error("A crew job needs a request");
			seed(projectId);
			return clone(startJob(projectId, trimmed).job);
		},
		async approvePlan(jobId) {
			const state = jobs.get(jobId);
			if (!state) throw new Error("Unknown crew job");
			approve(state);
			return clone(state.job);
		},
		async post(jobId, text) {
			const state = jobs.get(jobId);
			if (!state) throw new Error("Unknown crew job");
			const trimmed = text.trim();
			if (!trimmed) throw new Error("A post needs text");
			const crew = crewFor(state.job.projectId);
			const mentions = mentionsIn(trimmed, crew);
			const message = post(state, { kind: "user" }, "post", trimmed, { mentions });
			for (const memberId of mentions) state.replies.push({ memberId, text: "Got it, on it." });
			return clone(message);
		},
		step(count = 1) {
			for (let index = 0; index < count; index += 1) {
				for (const state of jobs.values()) {
					if (OPEN_PHASES.has(state.job.phase) || state.replies.length > 0) advance(state);
				}
			}
		},
		setScenario(scenario) {
			const projectIds = new Set([...seeded]);
			for (const [id, state] of jobs) if (projectIds.has(state.job.projectId)) jobs.delete(id);
			for (const projectId of projectIds) if (scenario !== "empty") addSampleJob(projectId, scenario);
		},
		dispose() {
			if (timer) clearInterval(timer);
		},
	};

	function statusFor(projectId: string): CrewProjectStatus {
		const crew = crewFor(projectId);
		const open = jobsFor(projectId).filter((state) => OPEN_PHASES.has(state.job.phase));
		const busy = new Map<string, CrewProjectStatus["busy"][number]>();
		for (const state of open) {
			for (const seat of state.job.seats) {
				if (seat.state !== "working" && seat.state !== "waiting") continue;
				const member = crew.find((item) => item.id === seat.memberId);
				if (!member || busy.has(member.id)) continue;
				busy.set(member.id, { memberId: member.id, look: member.look, name: member.name, state: seat.state });
			}
		}
		const onJob = crew.filter((member) => open.some((state) => state.job.seats.some((seat) => seat.memberId === member.id && !seat.standby)));
		return {
			projectId,
			busy: [...busy.values()],
			waitingForYou: open.some((state) => state.job.phase === "awaiting_approval"),
			openJobs: open.length,
			members: onJob.map((member) => ({ memberId: member.id, look: member.look, name: member.name })),
		};
	}

	return fake;
}

/** The request's first sentence without links: "Dark mode for the editor. Design: <link>" is "Dark mode for the editor". */
function titleFrom(text: string): string {
	const firstLine = text.split("\n")[0].replace(/https?:\/\/\S+/g, " ").replace(/\s+/g, " ").trim();
	const sentence = firstLine.split(/(?<=[.!?])\s/)[0].replace(/[.:,;!?]+$/, "").trim();
	const title = sentence || text.trim();
	return title.length > 60 ? `${title.slice(0, 57).trimEnd()}…` : title;
}

const BRANCH_SKIP = new Set(["the", "for", "and", "add", "with", "from", "into"]);

/** "crew/" and the title's first two telling words, as the Captain names the job branch: "Dark mode for the editor" is crew/dark-mode. */
function branchFor(title: string): string {
	const words = title.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((word) => word.length > 2 && !BRANCH_SKIP.has(word)).slice(0, 2);
	return `crew/${words.join("-") || "job"}`;
}

function joinNames(names: string[]): string {
	if (names.length <= 1) return names.join("");
	return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function clone<T>(value: T): T {
	return structuredClone(value);
}

function safeLocalStorage(): Pick<Storage, "getItem" | "setItem"> | null {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}
