// Fork addition (Crew). A fake crew engine for the browser preview: it seeds a
// crew per project, plays a scripted job after the user approves its plan, and
// answers @mentions. It serves members as the daemon does (naming new ones by
// the daemon's rules), so the screens cannot tell them apart, and runs jobs,
// which the daemon doesn't yet. Nothing here reaches the daemon.
import type {
	CrewAuthor,
	CrewContextItem,
	CrewContextItemInput,
	CrewCopyPart,
	CrewJob,
	CrewMember,
	CrewMemoryNote,
	CrewMessageKind,
	CrewProfile,
	CrewProjectStatus,
	CrewRecord,
	CrewRoomMessage,
	CrewSeat,
	CrewTask,
} from "../../types/crew";
import { AoError } from "../../../../../packages/shared/telemetry/ao-error";
import type { CrewJobsClient, CrewMembersClient, CrewMemoryClient, CrewProfileClient, CrewRecordsClient } from "./crew-client";
import {
	type CrewScriptBeat,
	DEFAULT_CREW,
	MEMBERS_KEY,
	PLAN_ADDS,
	SAMPLE_AGENT_FILES,
	SAMPLE_FIRST_WRITER,
	SAMPLE_JOB_TEXT,
	SAMPLE_PLAN,
	SAMPLE_RUNNING_BEATS,
	SAMPLE_SCRIPT,
	SAMPLE_TASKS,
	type SeatChange,
} from "./crew-fixtures";
import { captainOf, isOpenJob, membersOnJob } from "./crew-jobs";
import { callsFor, linksIn, mentionsIn } from "./crew-match";
import { readCrewPref, writeCrewPref } from "./crew-prefs";

/** What a called member waits on before the plan is approved. */
const STARTS_AFTER_YES = "Starts after your yes";
/** The member the Captain calls once the work is done. */
const CALLED_LAST = "reviewer";

/** States the preview can jump to, for screenshots and tests. */
export type CrewFakeScenario = "empty" | "awaiting" | "running" | "done";

export interface CrewFake extends CrewMembersClient, CrewJobsClient {
	/** The fake runs jobs itself, so as a CrewClient its jobs client is itself. */
	readonly jobs: CrewJobsClient;
	readonly records: CrewRecordsClient;
	readonly profile: CrewProfileClient;
	readonly memory: CrewMemoryClient;
	/** Plays the next beat of every job that is moving. */
	step(count?: number): void;
	/** Replaces every known project's jobs with one sample job in this state. */
	setScenario(scenario: CrewFakeScenario): void;
	/** Marks a seat waiting for user input with the given question, for tests. */
	setSeatWaiting(jobId: string, memberId: string, question: string): void;
	/** Cancels an open job where it stands, for tests: no screen cancels a job yet. */
	cancelJob(jobId: string): void;
	/** Stops the clock. */
	dispose(): void;
}

export interface CrewFakeOptions {
	/** Plays a beat this often while a job is moving; null plays only on step(). */
	autoAdvanceMs?: number | null;
	/** Where members are saved; the browser's localStorage when left out, nowhere when null. */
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

/** A job the clock moves: planning, at work, or owing the user a reply. A plan waiting for a yes stays put. */
function moving(state: JobState): boolean {
	return state.job.phase === "planning" || state.job.phase === "running" || state.replies.length > 0;
}

export function createCrewFake(options: CrewFakeOptions = {}): CrewFake {
	const now = options.now ?? (() => new Date());
	const storage = options.storage;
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
		const crew = saved ?? structuredClone([...DEFAULT_CREW]);
		members.set(projectId, crew);
		return crew;
	}

	function readSavedMembers(projectId: string): CrewMember[] | null {
		const raw = readCrewPref(MEMBERS_KEY(projectId), storage);
		if (!raw) return null;
		try {
			const parsed: unknown = JSON.parse(raw);
			return Array.isArray(parsed) ? (parsed as CrewMember[]) : null;
		} catch {
			return null;
		}
	}

	function memberOf(state: JobState, memberId: string): CrewMember | undefined {
		return crewFor(state.job.projectId).find((member) => member.id === memberId);
	}

	function seed(projectId: string) {
		if (seeded.has(projectId)) return;
		seeded.add(projectId);
		crewFor(projectId);
		if (initialScenario !== "empty") addSampleJob(projectId, initialScenario);
		wake();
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

	function setSeat(state: JobState, memberId: string, change: Partial<CrewSeat>) {
		let seat = state.job.seats.find((item) => item.memberId === memberId);
		if (seat) Object.assign(seat, change);
		else {
			const isStandby = Boolean(change.standby);
			seat = { memberId, ...(isStandby ? {} : { sessionId: `${state.job.projectId}-seat-${memberId}` }), state: "idle", ...change };
			state.job.seats.push(seat);
		}
		if (!seat.standby && !seat.sessionId) seat.sessionId = `${state.job.projectId}-seat-${memberId}`;
		if (change.state && change.state !== "working" && change.doing === undefined) delete seat.doing;
		if (change.waiting === undefined && (change.state === "working" || change.state === "done" || change.state === "failed")) delete seat.waiting;
	}

	function isWriter(state: JobState, memberId: string): boolean {
		return memberOf(state, memberId)?.access === "writes";
	}

	/** A writer starts working only with the pen; while another writer holds it, it waits its turn. */
	function changeSeat(state: JobState, memberId: string, change: SeatChange) {
		if (change.state === "working" && isWriter(state, memberId)) {
			const holder = state.job.pen;
			if (holder && holder !== memberId) {
				if (!state.waitingForPen.some((item) => item.memberId === memberId)) state.waitingForPen.push({ memberId, doing: change.doing });
				setSeat(state, memberId, { state: "idle", doing: `Next, after ${memberOf(state, holder)?.name ?? holder}`, waiting: { kind: "pen", afterMemberId: holder } });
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

	function startJob(projectId: string, text: string, mentionIds: readonly string[] = []): JobState {
		const crew = crewFor(projectId);
		const captain = captainOf(crew);
		const created = stamp();
		const calls = callsFor(text, crew);
		const shortTitle = titleFrom(text);
		const resolvedMentions = [
			...new Set([
				...mentionIds.filter((id) => crew.some((m) => m.id === id)),
				...mentionsIn(text, crew),
			]),
		];
		const state: JobState = {
			job: {
				id: newId("job"),
				projectId,
				title: shortTitle,
				titleSource: "pending",
				input: { text, links: linksIn(text) },
				phase: "planning",
				seats: [],
				tasks: [],
				branch: branchFor(shortTitle),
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
		post(state, { kind: "user" }, "post", text, { mentions: resolvedMentions });
		const taggedMembers = resolvedMentions
			.map((id) => crew.find((m) => m.id === id))
			.filter((m): m is CrewMember => Boolean(m && m.id !== captain?.id));
		const called = calls.map((call) => call.member);
		const byLink = calls.filter((call) => call.link).map((call) => call.member);
		const added = [
			...called.filter((member) => !byLink.includes(member)),
			...crew.filter((member) => PLAN_ADDS.includes(member.id) && !called.includes(member)),
		];
		const seatedMembers = [...new Set([...taggedMembers, ...byLink, ...added])];
		if (captain) {
			setSeat(state, captain.id, { state: "working", doing: "Reading the request" });
			const linkName = calls.some((call) => call.link?.kind === "figma") ? "The Figma link" : "The link";
			const parts = [
				byLink.length > 0 ? `${linkName} calls in the ${joinNames(byLink.map((member) => member.name))}` : "",
				added.length > 0 ? `${byLink.length > 0 ? "and " : ""}I'm adding the ${joinNames(added.map((member) => member.name))}` : "",
			].filter(Boolean);
			post(state, { kind: "member", memberId: captain.id }, "post", parts.length > 0 ? `Reading the request. ${parts.join(", ")}.` : "Reading the request.", {
				mentions: seatedMembers.map((member) => member.id),
			});
		}
		for (const member of seatedMembers) setSeat(state, member.id, { state: "idle", doing: STARTS_AFTER_YES, waiting: { kind: "start" } });
		// Only the members the plan calls get a seat, as on the floor boards. The Reviewer is called at the end, on one job
		// at a time: a second job while it waits on another goes without it (the boards' Export CSV).
		const reviewer = crew.find((member) => member.id === CALLED_LAST);
		const waiting = [...jobs.values()].some((other) => other !== state && isOpenJob(other.job) && other.job.seats.some((seat) => seat.memberId === CALLED_LAST && seat.standby));
		if (reviewer && !waiting && !state.job.seats.some((seat) => seat.memberId === reviewer.id)) setSeat(state, reviewer.id, { state: "idle", doing: "Called at the end", standby: true, waiting: { kind: "standby" } });
		return state;
	}

	function settleGeneratedTitle(state: JobState) {
		if (state.job.titleSource === "user" || state.job.titleSource === "named") return;
		state.job.title = shortTitleFrom(state.job.input.text);
		state.job.titleSource = "named";
		state.job.updatedAt = stamp();
	}

	/** The Captain writes the whole plan into its message, as an agent would; the job keeps the steps for the screens that list them. */
	function proposePlan(state: JobState) {
		settleGeneratedTitle(state);
		const captain = captainOf(crewFor(state.job.projectId));
		state.job.plan = { ...SAMPLE_PLAN, steps: [...SAMPLE_PLAN.steps] };
		state.job.phase = "awaiting_approval";
		if (captain) {
			setSeat(state, captain.id, { state: "waiting", doing: "Waiting for your yes", waiting: { kind: "approval" } });
			post(state, { kind: "member", memberId: captain.id }, "plan", planText(SAMPLE_PLAN.summary, SAMPLE_PLAN.steps));
		}
	}

	function approve(state: JobState) {
		if (state.job.phase !== "awaiting_approval" || !state.job.plan) return;
		state.job.plan.approvedAt = stamp();
		state.job.phase = "running";
		post(state, { kind: "user" }, "approval", "You approved the plan");
		const crew = crewFor(state.job.projectId);
		state.job.tasks = SAMPLE_TASKS.filter((task) => memberOf(state, task.assignee)).map((task) => ({
			id: `${state.job.id}-${task.key}`,
			jobId: state.job.id,
			title: task.title,
			assigneeId: task.assignee,
			state: "pending",
			updatedAt: stamp(),
		}));
		for (const seat of state.job.seats) {
			if (seat.doing === STARTS_AFTER_YES) delete seat.doing;
			if (seat.waiting?.kind === "start" || seat.waiting?.kind === "approval") delete seat.waiting;
		}
		const captain = captainOf(crew);
		if (captain) setSeat(state, captain.id, { state: "working", doing: "Watching the room" });
		if (isWriter(state, SAMPLE_FIRST_WRITER)) state.job.pen = SAMPLE_FIRST_WRITER;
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
		if (!memberOf(state, beat.from)) return;
		const mentions = (beat.mentions ?? []).filter((id) => memberOf(state, id));
		post(state, { kind: "member", memberId: beat.from }, beat.kind, beat.text, {
			mentions,
			...(beat.handoffTo ? { handoff: { toId: beat.handoffTo } } : {}),
		});
		// A member on standby joins the job when the Captain calls them by name.
		if (beat.from === captainOf(crewFor(state.job.projectId))?.id) {
			for (const seat of state.job.seats) if (seat.standby && mentions.includes(seat.memberId)) seat.standby = false;
		}
		if (beat.handoffTo && memberOf(state, beat.handoffTo)) passPen(state, beat.handoffTo);
		for (const [memberId, seat] of Object.entries(beat.seats ?? {})) {
			if (memberOf(state, memberId)) changeSeat(state, memberId, seat);
		}
		for (const [key, taskState] of Object.entries(beat.tasks ?? {})) {
			const task = state.job.tasks.find((item) => item.id === `${state.job.id}-${key}`);
			if (task) Object.assign(task, { state: taskState, updatedAt: stamp() } satisfies Partial<CrewTask>);
		}
	}

	function advance(state: JobState) {
		const reply = state.replies.shift();
		if (reply) {
			post(state, { kind: "member", memberId: reply.memberId }, "post", reply.text);
			return;
		}
		if (state.job.phase === "planning") {
			if (state.job.titleSource === "pending") {
				settleGeneratedTitle(state);
			}
			proposePlan(state);
			return;
		}
		if (state.job.phase !== "running") return;
		// The last beat finishes the job, so a running job always has one left.
		const beat = SAMPLE_SCRIPT[state.beat];
		if (!beat) return;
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
		const state = startJob(projectId, SAMPLE_JOB_TEXT);
		proposePlan(state);
		if (scenario === "awaiting") return;
		approve(state);
		const beats = scenario === "running" ? SAMPLE_RUNNING_BEATS : SAMPLE_SCRIPT.length;
		for (let index = 0; index < beats; index += 1) advance(state);
	}

	let clock: ReturnType<typeof setInterval> | null = null;

	/** Runs the clock while some job is moving; it stops itself once none is, so an idle preview does no work. */
	function wake() {
		if (!options.autoAdvanceMs || clock || !anyMoving()) return;
		clock = setInterval(() => {
			fake.step();
			if (!anyMoving()) sleep();
		}, options.autoAdvanceMs);
	}

	function anyMoving(): boolean {
		return [...jobs.values()].some(moving);
	}

	function sleep() {
		if (clock) clearInterval(clock);
		clock = null;
	}

	function save(projectId: string, next: CrewMember[]): CrewMember[] {
		const named = next.map((member) => ({ ...member }));
		named.forEach((member, index) => {
			if (!member.id) member.id = freeLabel(idFrom(member.name), "-", named, index);
		});
		members.set(projectId, named);
		writeCrewPref(MEMBERS_KEY(projectId), JSON.stringify(named), storage);
		return structuredClone(named);
	}

	const profiles = new Map<string, CrewProfile>();
	const memories = new Map<string, CrewMemoryNote[]>();
	const memorySeq = new Map<string, number>();
	const recordsMap = new Map<string, CrewRecord[]>();

	function classifyLink(raw: string): "figma" | "github" | "other" {
		try {
			const host = new URL(raw).hostname.toLowerCase();
			if (host === "figma.com" || host.endsWith(".figma.com")) return "figma";
			if (host === "github.com" || host.endsWith(".github.com")) return "github";
		} catch {
			// fall through
		}
		return "other";
	}

	function profileFor(projectId: string): CrewProfile {
		const existing = profiles.get(projectId);
		if (existing) return existing;
		const seededProfile: CrewProfile = {
			instructions:
				"Answer in British English.\nNever edit README.md or anything under legal/.\nUse pnpm, not npm.\nEvery UI change needs a screenshot in the room before the hand-off.",
			context: [
				{ id: "arch-notes", kind: "file", title: "Architecture notes", target: "docs/architecture.md", note: "start here" },
				{ id: "editor-designs", kind: "link", title: "Editor designs", target: "https://figma.com/design/EXAMPLE/editor", note: "the source of truth for colours", linkKind: "figma" },
				{ id: "open-bugs", kind: "link", title: "Open bugs", target: "https://github.com/acme/ao-demo/issues?label=bug", linkKind: "github" },
				{ id: "api-types", kind: "file", title: "API types", target: "src/api/schema.ts", note: "generated; never edit by hand" },
			],
			updatedAt: stamp(),
		};
		profiles.set(projectId, seededProfile);
		return seededProfile;
	}

	function recordsFor(projectId: string): CrewRecord[] {
		const existing = recordsMap.get(projectId);
		if (existing) return existing;
		const ts = stamp();
		const seededRecords: CrewRecord[] = [
			{
				id: `${projectId}-rec-d7`, projectId, kind: "decision", number: 7, code: "D-7",
				title: "Dark theme is a setting, not system-only", status: "decided", decidedBy: "user",
				rejected: [], doneWhen: [], featureRefs: [], createdAt: ts, updatedAt: ts,
			},
			{
				id: `${projectId}-rec-d6`, projectId, kind: "decision", number: 6, code: "D-6",
				title: "Exports page at 10k rows", status: "decided", decidedBy: "crew",
				rejected: [], doneWhen: [], featureRefs: [], createdAt: ts, updatedAt: ts,
			},
			{
				id: `${projectId}-rec-c14`, projectId, kind: "change", number: 14, code: "C-14",
				title: "Page CSV exports above 10k rows", status: "changed",
				rejected: [], doneWhen: [], featureRefs: [], createdAt: ts, updatedAt: ts,
			},
			{
				id: `${projectId}-rec-f5`, projectId, kind: "feature", number: 5, code: "F-5",
				title: "Dark mode for the editor", status: "building",
				rejected: [], doneWhen: ["Contrast ratio >= 4.5:1", "Theme persists on reload"], featureRefs: [], createdAt: ts, updatedAt: ts,
			},
		];
		recordsMap.set(projectId, seededRecords);
		return seededRecords;
	}

	function memoryFor(projectId: string): CrewMemoryNote[] {
		const existing = memories.get(projectId);
		if (existing) return existing;
		const ts = stamp();
		const seededNotes: CrewMemoryNote[] = [
			{
				id: `${projectId}-m-4`, projectId, number: 4, code: "M-4",
				text: "Checkout tests are flaky on CI only; run them with --runInBand",
				source: "user", pinned: true, archived: false, createdAt: ts, updatedAt: ts,
			},
			{
				id: `${projectId}-m-3`, projectId, number: 3, code: "M-3",
				text: "Dark theme tokens live in docs/design/dark.md",
				source: "pm", sourceRecordId: `${projectId}-rec-d7`, sourceRecordCode: "D-7",
				pinned: true, archived: false, createdAt: ts, updatedAt: ts,
			},
			{
				id: `${projectId}-m-2`, projectId, number: 2, code: "M-2",
				text: "The Reviewer wants screenshots for every UI change",
				source: "pm", pinned: false, archived: false, createdAt: ts, updatedAt: ts,
			},
			{
				id: `${projectId}-m-1`, projectId, number: 1, code: "M-1",
				text: "Older export note kept in archive",
				source: "user", pinned: false, archived: true, createdAt: ts, updatedAt: ts,
			},
		];
		memories.set(projectId, seededNotes);
		memorySeq.set(projectId, 4);
		return seededNotes;
	}

	function normalizeContextInputs(items: CrewContextItemInput[]): CrewContextItem[] {
		const used = new Set<string>();
		return items.map((item, idx) => {
			const base = item.id?.trim() || idFrom(item.title || `item-${idx + 1}`);
			let id = base;
			for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
			used.add(id);
			const out: CrewContextItem = {
				id,
				kind: item.kind,
				title: item.title.trim(),
				target: item.target.trim(),
				...(item.note?.trim() ? { note: item.note.trim() } : {}),
				...(item.kind === "link" ? { linkKind: classifyLink(item.target.trim()) } : {}),
			};
			return out;
		});
	}

	const fakeRecords: CrewRecordsClient = {
		async listRecords(projectId, filter) {
			const list = recordsFor(projectId).filter((r) => {
				if (filter?.kind && r.kind !== filter.kind) return false;
				if (filter?.status && r.status !== filter.status) return false;
				return true;
			});
			return structuredClone(list);
		},
		async exportRecords() {
			return ["docs/crew/decisions.md", "docs/crew/changes.md", "docs/crew/features.md"];
		},
	};

	const fakeProfile: CrewProfileClient = {
		async getProfile(projectId) {
			return structuredClone(profileFor(projectId));
		},
		async saveProfile(projectId, input) {
			const saved: CrewProfile = {
				instructions: input.instructions.trim(),
				context: normalizeContextInputs(input.context),
				updatedAt: stamp(),
			};
			profiles.set(projectId, saved);
			return structuredClone(saved);
		},
		async copyCrew(dstProjectId, input) {
			const parts = new Set<CrewCopyPart>(input.parts);
			if (parts.has("members")) {
				const open = jobsFor(dstProjectId).some((st) => isOpenJob(st.job));
				if (open) {
					throw new AoError("CREW_JOB_OPEN", "Finish or cancel open crew jobs in the destination project before replacing its members");
				}
				save(dstProjectId, crewFor(input.fromProjectId));
			}
			if (parts.has("rules") || parts.has("context")) {
				const src = profileFor(input.fromProjectId);
				const dst = profileFor(dstProjectId);
				const next: CrewProfile = {
					instructions: parts.has("rules") ? src.instructions : dst.instructions,
					context: parts.has("context") ? structuredClone(src.context) : dst.context,
					updatedAt: stamp(),
				};
				profiles.set(dstProjectId, next);
			}
			return structuredClone({
				members: crewFor(dstProjectId),
				profile: profileFor(dstProjectId),
			});
		},
	};

	const fakeMemory: CrewMemoryClient = {
		async listMemory(projectId, includeArchived = false) {
			const list = memoryFor(projectId)
				.filter((n) => includeArchived || !n.archived)
				.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.number - a.number);
			return structuredClone(list);
		},
		async createMemory(projectId, input) {
			const text = input.text.trim();
			if (!text) throw new AoError("CREW_INVALID", "memory note text cannot be empty");
			const list = memoryFor(projectId);
			const nextNum = (memorySeq.get(projectId) ?? list.length) + 1;
			memorySeq.set(projectId, nextNum);
			const ts = stamp();
			const rec = input.sourceRecordId
				? recordsFor(projectId).find((r) => r.id === input.sourceRecordId || r.code.toLowerCase() === input.sourceRecordId!.toLowerCase())
				: undefined;
			const note: CrewMemoryNote = {
				id: `${projectId}-m-${nextNum}`,
				projectId,
				number: nextNum,
				code: `M-${nextNum}`,
				text,
				source: "user",
				...(rec ? { sourceRecordId: rec.id, sourceRecordCode: rec.code } : {}),
				...(input.jobId ? { jobId: input.jobId } : {}),
				pinned: Boolean(input.pinned),
				archived: false,
				createdAt: ts,
				updatedAt: ts,
			};
			list.unshift(note);
			return structuredClone(note);
		},
		async updateMemory(projectId, noteId, input) {
			const list = memoryFor(projectId);
			const note = list.find((n) => n.id === noteId);
			if (!note) throw new AoError("CREW_MEMORY_NOT_FOUND", "crew memory note was not found");
			if (input.text !== undefined) note.text = input.text.trim();
			if (input.pinned !== undefined) note.pinned = input.pinned;
			if (input.archived !== undefined) note.archived = input.archived;
			note.updatedAt = stamp();
			return structuredClone(note);
		},
		async deleteMemory(projectId, noteId) {
			const list = memoryFor(projectId);
			const idx = list.findIndex((n) => n.id === noteId);
			if (idx < 0) throw new AoError("CREW_MEMORY_NOT_FOUND", "crew memory note was not found");
			list.splice(idx, 1);
		},
	};

	const fake: CrewFake = {
		get jobs() {
			return fake;
		},
		records: fakeRecords,
		profile: fakeProfile,
		memory: fakeMemory,
		async listMembers(projectId) {
			return structuredClone(crewFor(projectId));
		},
		async saveMembers(projectId, next) {
			return save(projectId, next);
		},
		async listAgentFiles() {
			return SAMPLE_AGENT_FILES.map(({ path, name, description }) => ({ path, name, description }));
		},
		async importMember(projectId, path, look) {
			const file = SAMPLE_AGENT_FILES.find((item) => item.path === path);
			if (!file) throw new AoError("CREW_AGENT_FILE_NOT_FOUND", `The project has no agent file "${path}" that fits on a crew`);
			const crew = crewFor(projectId);
			return save(projectId, [...crew, {
				id: "", role: "member", name: freeLabel(file.name, " ", crew, -1), look, description: file.description,
				instructions: file.instructions, callWhen: [], access: "reads", importedFrom: file.path,
			}]);
		},
		async status(projectIds) {
			return projectIds.map((projectId) => statusFor(projectId));
		},
		async listJobs(projectId) {
			return structuredClone(jobsFor(projectId).map((state) => state.job).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
		},
		async getRoom(jobId, afterSequence = 0) {
			const state = jobs.get(jobId);
			if (!state) throw new AoError("CREW_JOB_NOT_FOUND", "Unknown crew job");
			return structuredClone(state.messages.filter((message) => message.sequence > afterSequence));
		},
		async createJob(projectId, text, mentions) {
			const trimmed = text.trim();
			if (!trimmed) throw new AoError("CREW_JOB_REQUEST_EMPTY", "A crew job needs a request");
			seed(projectId);
			const state = startJob(projectId, trimmed, mentions);
			wake();
			return structuredClone(state.job);
		},
		async renameJob(jobId, title) {
			const state = jobs.get(jobId);
			if (!state) throw new AoError("CREW_JOB_NOT_FOUND", "Unknown crew job");
			const trimmed = title.trim();
			if (!trimmed || trimmed.length > 80) throw new AoError("CREW_JOB_TITLE_INVALID", "Job title must be 1 to 80 characters");
			state.job.title = trimmed;
			state.job.titleSource = "user";
			state.job.updatedAt = stamp();
			return structuredClone(state.job);
		},
		async archiveJob(jobId, archived = true) {
			const state = jobs.get(jobId);
			if (!state) throw new AoError("CREW_JOB_NOT_FOUND", "Unknown crew job");
			if (archived && isOpenJob(state.job)) {
				throw new AoError("CREW_JOB_OPEN", "Only done or cancelled crew jobs can be archived");
			}
			state.job.archivedAt = archived ? stamp() : undefined;
			state.job.updatedAt = stamp();
			return structuredClone(state.job);
		},
		async getSessionSeat(sessionId) {
			for (const state of jobs.values()) {
				const found = state.job.seats.find((s) => s.sessionId === sessionId);
				if (found) {
					return { projectId: state.job.projectId, jobId: state.job.id, memberId: found.memberId };
				}
			}
			return null;
		},
		async approvePlan(jobId) {
			const state = jobs.get(jobId);
			if (!state) throw new AoError("CREW_JOB_NOT_FOUND", "Unknown crew job");
			approve(state);
			wake();
			return structuredClone(state.job);
		},
		async post(jobId, text, mentionIds = []) {
			const state = jobs.get(jobId);
			if (!state) throw new AoError("CREW_JOB_NOT_FOUND", "Unknown crew job");
			const trimmed = text.trim();
			if (!trimmed) throw new AoError("CREW_POST_EMPTY", "A post needs text");
			// The composer's chips name members by id; a typed "@Name" counts too.
			const mentions = [...new Set([...mentionIds.filter((id) => memberOf(state, id)), ...mentionsIn(trimmed, crewFor(state.job.projectId))])];
			const message = post(state, { kind: "user" }, "post", trimmed, { mentions });
			for (const memberId of mentions) state.replies.push({ memberId, text: "Got it, on it." });
			wake();
			return structuredClone(message);
		},
		async cancel(jobId) {
			const state = jobs.get(jobId);
			if (!state) throw new AoError("CREW_JOB_NOT_FOUND", "Unknown crew job");
			fake.cancelJob(jobId);
			return structuredClone(state.job);
		},
		async pauseJob(jobId) {
			const state = jobs.get(jobId);
			if (!state) throw new AoError("CREW_JOB_NOT_FOUND", "Unknown crew job");
			state.job.pausedAt = now().toISOString();
			for (const seat of state.job.seats) {
				if (seat.state === "working") seat.state = "idle";
			}
			post(state, { kind: "system" }, "post", "Crew paused.");
			return structuredClone(state.job);
		},
		async resumeJob(jobId) {
			const state = jobs.get(jobId);
			if (!state) throw new AoError("CREW_JOB_NOT_FOUND", "Unknown crew job");
			delete state.job.pausedAt;
			delete state.job.budgetBlocked;
			post(state, { kind: "system" }, "post", "Crew resumed.");
			wake();
			return structuredClone(state.job);
		},
		async callMember(jobId, memberId, reason) {
			const state = jobs.get(jobId);
			if (!state) throw new AoError("CREW_JOB_NOT_FOUND", "Unknown crew job");
			const member = memberOf(state, memberId);
			if (!member) throw new AoError("CREW_MEMBER_NOT_FOUND", `Unknown crew member "${memberId}"`);
			setSeat(state, memberId, { standby: false, state: "working", doing: reason || "Joining the job" });
			post(state, { kind: "system" }, "post", `Called ${member.name} onto the job.`);
			return structuredClone(state.job);
		},
		async handoff(jobId, toMemberId, note) {
			const state = jobs.get(jobId);
			if (!state) throw new AoError("CREW_JOB_NOT_FOUND", "Unknown crew job");
			const to = memberOf(state, toMemberId);
			if (!to) throw new AoError("CREW_MEMBER_NOT_FOUND", `Unknown crew member "${toMemberId}"`);
			const prevPen = state.job.pen;
			if (prevPen && prevPen !== toMemberId) {
				setSeat(state, prevPen, { state: "idle", doing: "Handed off" });
			}
			passPen(state, toMemberId);
			if (state.job.pen === toMemberId) {
				setSeat(state, toMemberId, { standby: false, state: "working", doing: note || "Editing" });
			}
			post(state, { kind: "system" }, "handoff", note || `Handed the pen to ${to.name}.`, {
				handoff: { toId: toMemberId },
			});
			return structuredClone(state.job);
		},
		step(count = 1) {
			for (let index = 0; index < count; index += 1) {
				for (const state of jobs.values()) if (moving(state)) advance(state);
			}
		},
		setScenario(scenario) {
			for (const [id, state] of jobs) if (seeded.has(state.job.projectId)) jobs.delete(id);
			for (const projectId of seeded) if (scenario !== "empty") addSampleJob(projectId, scenario);
			wake();
		},
		setSeatWaiting(jobId, memberId, question) {
			const state = jobs.get(jobId);
			if (!state) return;
			setSeat(state, memberId, { state: "waiting", doing: question, waiting: { kind: "input" } });
			state.job.updatedAt = stamp();
		},
		cancelJob(jobId) {
			const state = jobs.get(jobId);
			if (!state || !isOpenJob(state.job)) return;
			state.job.phase = "cancelled";
			state.job.pen = undefined;
			state.job.updatedAt = stamp();
			state.waitingForPen = [];
			// Replies owed would keep the job moving.
			state.replies = [];
		},
		dispose: sleep,
	};

	function statusFor(projectId: string): CrewProjectStatus {
		const crew = crewFor(projectId);
		const open = jobsFor(projectId).filter((state) => isOpenJob(state.job));
		const onJobs = new Set(open.flatMap((state) => membersOnJob(state.job, crew).map((member) => member.id)));
		const onJob = crew.filter((member) => onJobs.has(member.id));
		return {
			projectId,
			working: crew.filter((member) => open.some((state) => state.job.seats.some((seat) => seat.memberId === member.id && seat.state === "working"))).length,
			waitingForYou: open.some((state) => state.job.phase === "awaiting_approval"),
			openJobs: open.length,
			members: onJob.map((member) => ({ memberId: member.id, look: member.look, name: member.name })),
		};
	}

	return fake;
}

/** A new member's id from its name, as the daemon makes it: "Docs writer" is docs-writer. */
function idFrom(name: string): string {
	return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "") || "member";
}

/** base, or base with the first free number after it, that no member but crew[self] has as an id or a name, in any case. */
function freeLabel(base: string, separator: string, crew: readonly CrewMember[], self: number): string {
	const taken = (label: string) => crew.some((member, index) => index !== self && [member.id, member.name].some((used) => used.toLowerCase() === label.toLowerCase()));
	let label = base;
	for (let n = 2; taken(label); n += 1) label = `${base}${separator}${n}`;
	return label;
}

/** The request's first sentence without links: "Dark mode for the editor. Design: <link>" is "Dark mode for the editor". */
function titleFrom(text: string): string {
	const firstLine = text.split("\n")[0].replace(/https?:\/\/\S+/g, " ").replace(/\s+/g, " ").trim();
	const sentence = firstLine.split(/(?<=[.!?])\s/)[0].replace(/[.:,;!?]+$/, "").trim();
	const title = sentence || text.trim();
	return title.length > 60 ? `${title.slice(0, 57).trimEnd()}…` : title;
}

/** Short automatic title generated after the first planning beat in the sample engine. */
function shortTitleFrom(text: string): string {
	const cleaned = titleFrom(text)
		.replace(/@[a-z0-9_-]+/gi, "")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/^hey\s+captain[,:\s-]+/i, "")
		.trim();
	if (!cleaned) return titleFrom(text);
	const cap = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
	return cap.length > 48 ? `${cap.slice(0, 47).trimEnd()}…` : cap;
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

function planText(summary: string, steps: readonly string[]): string {
	return [summary, "", ...steps.map((step, index) => `${index + 1}. ${step}`)].join("\n");
}
