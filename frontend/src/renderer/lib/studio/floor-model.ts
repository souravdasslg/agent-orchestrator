// Fork addition (Crew). What the Studio floor shows, decided from the
// project's crew jobs and members alone: which job sits at which island,
// which job is in the glass room, where each member stands, and what the
// big screen and the wall list. Places are logical here; floor-layout.ts
// turns them into grid points. The rules follow the approved floor boards.
import type { CrewJob, CrewMember, CrewSeat, CrewSeatState, CrewSeatWaiting, CrewTask } from "../../types/crew";
import { captainOf, isOpenJob } from "../crew/crew-jobs";
import { foosballOut, ISLAND_SLOTS } from "./floor-layout";

/**
 * Where a member stands: at a desk of an island, in the glass room, at your
 * desk with a plan, or in the lounge. In the lounge with a job, they work on
 * it from the sofa: the job has no desk for them.
 */
export type FloorPlace =
	| { kind: "island"; jobId: string; slot: number; desk: "head" | number }
	| { kind: "room"; jobId: string; at: "screen" | "table" }
	| { kind: "yourDesk"; jobId: string }
	| { kind: "lounge"; jobId?: string };

export interface FloorPerson {
	memberId: string;
	sessionId?: string;
	place: FloorPlace;
	/** The state of the seat at their place; a member in the lounge with no seat anywhere is free; a head celebrating a first-row ship is ready. */
	state: CrewSeatState | "free" | "ready";
	doing?: string;
	waiting?: CrewSeatWaiting;
	/** Named in a plan but called in later. */
	standby: boolean;
	holdsPen: boolean;
	/** At their island desk, and the one the pen goes to next. */
	next: boolean;
}

/** Whether a desk's owner sits at it, is somewhere else on the floor (their face shows faded), or is in the lounge (it waits empty). */
type DeskOccupant = "here" | "away" | "empty";

interface FloorDesk {
	memberId: string;
	occupant: DeskOccupant;
}

export interface FloorIsland {
	jobId: string;
	slot: number;
	/** The Captain's desk at the head of the island. */
	head?: FloorDesk;
	/** One desk per other member with a seat, in roster order, as many as the island has. */
	desks: FloorDesk[];
	pen?: string;
}

interface FloorRoom {
	jobId: string;
	phase: "planning" | "awaiting_approval";
	steps: string[];
	/** At the screen while the plan is being drafted. */
	presenter?: string;
	/** Seated at the table, in roster order. */
	table: string[];
}

export type StepMark = "done" | "now" | "todo";

/** One row of the big screen. */
export interface FloorScreenRow {
	jobId: string;
	title: string;
	/** Captain first, then whoever has tasks, else whoever has a seat; at most three. */
	faces: string[];
	status: "running" | "planning" | "awaiting_approval";
	steps: StepMark[];
	/** A running job without an island: its faces are faded. */
	faded: boolean;
}

export type StickyColumn = "todo" | "doing" | "done";

export interface FloorSticky {
	taskId: string;
	title: string;
	assigneeId?: string;
	column: StickyColumn;
}

export interface FloorModel {
	islands: FloorIsland[];
	room?: FloorRoom;
	/** The newest plan waiting for the user's yes, shown at your desk. */
	planJobId?: string;
	/** Everyone on the crew, in roster order, each once. */
	people: FloorPerson[];
	/** The big screen's rows, as many as it shows. */
	screen: FloorScreenRow[];
	/** Open jobs past the screen's rows: "+N more". */
	screenMore: number;
	/** The tasks of the job at the first island, on the wall board. */
	stickies: FloorSticky[];
	/** The foosball table is out while an island could still go up somewhere. */
	foosball: boolean;
	/** No open job: the footer offers Start a job in place of the composer. */
	startJob: boolean;
}

const MAX_FACES = 3;
/** Rows on the big screen before "+N more". */
export const SCREEN_ROWS = 5;

const byNewest = (a: CrewJob, b: CrewJob) => b.createdAt.localeCompare(a.createdAt);
const byOldest = (a: CrewJob, b: CrewJob) => a.createdAt.localeCompare(b.createdAt);

/** The members in an island's seat order: the head slot (index 0, undefined if absent), then each desk in order. */
export function seatOrder(island: Pick<FloorIsland, "head" | "desks">): Array<string | undefined> {
	return [island.head?.memberId, ...island.desks.map((desk) => desk.memberId)];
}

/**
 * The floor for a project's jobs and crew. Pass the last floor so a running
 * job keeps its island while it runs; without one, islands go oldest first.
 */
export function buildFloor(jobs: readonly CrewJob[], members: readonly CrewMember[], previous?: FloorModel): FloorModel {
	const open = jobs.filter(isOpenJob);
	const captainId = captainOf(members)?.id;
	const oldestRunning = open.filter((job) => job.phase === "running").sort(byOldest);
	const slotOf = assignSlots(oldestRunning, members, captainId, previous);
	const roomJob = open.filter((job) => job.phase === "planning" || job.phase === "awaiting_approval").sort(byNewest)[0];
	const planJob = open.filter((job) => job.phase === "awaiting_approval").sort(byNewest)[0];
	const floor: FloorJobs = {
		placed: open.filter((job) => slotOf.has(job.id) || job.id === roomJob?.id).sort(byNewest),
		running: [...oldestRunning].sort(byNewest),
		planJob,
		roomJob,
		slotOf,
		desksOf: new Map([...slotOf].map(([jobId, slot]) => [jobId, deskMembers(open.find((job) => job.id === jobId)!, members, captainId, slot)])),
	};

	const people = members.map((member) => placePerson(member, captainId, floor));
	const placeOf = new Map(people.map((person) => [person.memberId, person.place]));
	const desk = (memberId: string, jobId: string): FloorDesk => {
		const place = placeOf.get(memberId);
		if (!place || place.kind === "lounge") return { memberId, occupant: "empty" };
		return { memberId, occupant: place.kind === "island" && place.jobId === jobId ? "here" : "away" };
	};

	const islands: FloorIsland[] = [...slotOf].map(([jobId, slot]) => {
		const job = open.find((candidate) => candidate.id === jobId)!;
		return {
			jobId,
			slot,
			head: captainId && job.seats.some((seat) => seat.memberId === captainId) ? desk(captainId, jobId) : undefined,
			desks: floor.desksOf.get(jobId)!.map((memberId) => desk(memberId, jobId)),
			pen: job.pen,
		};
	}).sort((a, b) => a.slot - b.slot);

	const room = roomJob ? {
		jobId: roomJob.id,
		phase: roomJob.phase as FloorRoom["phase"],
		steps: roomJob.plan?.steps ?? [],
		presenter: people.find((person) => person.place.kind === "room" && person.place.jobId === roomJob.id && person.place.at === "screen")?.memberId,
		table: people.filter((person) => person.place.kind === "room" && person.place.jobId === roomJob.id && person.place.at === "table").map((person) => person.memberId),
	} : undefined;

	const firstIsland = islands[0] && open.find((job) => job.id === islands[0].jobId);
	// The big screen: running jobs oldest first, then the ones being planned or waiting for a yes, oldest first.
	const onScreen = [...oldestRunning, ...open.filter((job) => job.phase !== "running").sort(byOldest)];
	return {
		islands,
		room,
		planJobId: planJob?.id,
		people,
		screen: onScreen.slice(0, SCREEN_ROWS).map((job) => screenRow(job, members, captainId, slotOf)),
		screenMore: Math.max(0, onScreen.length - SCREEN_ROWS),
		stickies: firstIsland ? firstIsland.tasks.map(sticky) : [],
		foosball: foosballOut(slotOf.values()),
		startJob: open.length === 0,
	};
}

/** The jobs a member can be placed by. */
interface FloorJobs {
	/** Jobs with a place on the floor (an island or the glass room), newest first. */
	placed: CrewJob[];
	/** Running jobs, newest first: a member with no place on the floor works on one from the sofa. */
	running: CrewJob[];
	planJob?: CrewJob;
	roomJob?: CrewJob;
	slotOf: Map<string, number>;
	/** Each island's desk owners in order, by job. */
	desksOf: Map<string, string[]>;
}

/** The members with a seat on the job other than the Captain, standby included (their desk waits for them), in roster order. */
function otherMembers(job: CrewJob, members: readonly CrewMember[], captainId: string | undefined): CrewMember[] {
	return members.filter((member) => member.id !== captainId && job.seats.some((seat) => seat.memberId === member.id));
}

/** The members with a desk at the job's island, in roster order: the first ones, as many as it has desks. */
function deskMembers(job: CrewJob, members: readonly CrewMember[], captainId: string | undefined, slot: number): string[] {
	return otherMembers(job, members, captainId).slice(0, ISLAND_SLOTS[slot].desks).map((member) => member.id);
}

/**
 * Running jobs, oldest first, keep the slot they had and otherwise take the
 * first free slot their desks fit; a slot is free while nothing stands on
 * any of its places. The overflow island (the first row) takes any job: a
 * job with more members than its desks has its first ones there.
 */
function assignSlots(running: CrewJob[], members: readonly CrewMember[], captainId: string | undefined, previous: FloorModel | undefined): Map<string, number> {
	const fits = (job: CrewJob, slot: number) => ISLAND_SLOTS[slot].overflow || otherMembers(job, members, captainId).length <= ISLAND_SLOTS[slot].desks;
	const slotOf = new Map<string, number>();
	const used = new Set<number>();
	const free = (slot: number) => ISLAND_SLOTS[slot].covers.every((place) => !used.has(place));
	const take = (job: CrewJob, slot: number) => {
		slotOf.set(job.id, slot);
		for (const place of ISLAND_SLOTS[slot].covers) used.add(place);
	};
	for (const island of previous?.islands ?? []) {
		const job = running.find((candidate) => candidate.id === island.jobId);
		if (job && fits(job, island.slot) && free(island.slot)) take(job, island.slot);
	}
	for (const job of running) {
		if (slotOf.has(job.id)) continue;
		const slot = ISLAND_SLOTS.findIndex((_, index) => free(index) && fits(job, index));
		if (slot >= 0) take(job, slot);
	}
	return slotOf;
}

function liveSeat(job: CrewJob, memberId: string): CrewSeat | undefined {
	return job.seats.find((seat) => seat.memberId === memberId && !seat.standby);
}

/**
 * Each member once, at the first of: the Captain of a plan waiting for a yes,
 * at your desk; the pen holder, at their island; a working seat with a place,
 * newest job first; any seat with a place, newest job first. With no place on
 * the floor, a running job they are on is worked from the sofa: the one whose
 * pen they hold, else a working seat, else any, newest job first. Else the
 * lounge.
 */
function placePerson(member: CrewMember, captainId: string | undefined, floor: FloorJobs): FloorPerson {
	const seated = (job: CrewJob, seat: CrewSeat, place: FloorPlace): FloorPerson => ({
		memberId: member.id,
		...(seat.sessionId ? { sessionId: seat.sessionId } : {}),
		place,
		state: seat.state,
		doing: seat.doing,
		...(seat.waiting ? { waiting: seat.waiting } : {}),
		standby: false,
		holdsPen: place.kind !== "yourDesk" && job.pen === member.id,
		next: place.kind === "island" && nextWriter(job, floor.running) === member.id,
	});
	/** The first job, by the first test it passes (then a working seat, then any), where the member has a live seat and a place. */
	const pick = (jobs: CrewJob[], place: (job: CrewJob) => FloorPlace | undefined, first: (job: CrewJob) => boolean) => {
		const live = jobs.flatMap((job) => {
			const seat = liveSeat(job, member.id);
			return seat ? [{ job, seat }] : [];
		});
		const tests: Array<(job: CrewJob, seat: CrewSeat) => boolean> = [first, (_, seat) => seat.state === "working", () => true];
		for (const test of tests) {
			for (const { job, seat } of live) {
				const at = test(job, seat) ? place(job) : undefined;
				if (at) return seated(job, seat, at);
			}
		}
		return undefined;
	};
	const { planJob, slotOf } = floor;
	const planSeat = planJob && member.id === captainId ? liveSeat(planJob, member.id) : undefined;
	if (planJob && planSeat) return seated(planJob, planSeat, { kind: "yourDesk", jobId: planJob.id });
	const holdsPen = (job: CrewJob) => job.pen === member.id;
	const placed = pick(floor.placed, (job) => placeAt(job, member.id, captainId, floor), (job) => slotOf.has(job.id) && holdsPen(job))
		?? pick(floor.running, (job) => ({ kind: "lounge", jobId: job.id }), holdsPen);
	if (placed) return placed;
	const standby = [...floor.placed, ...floor.running].map((job) => job.seats.find((seat) => seat.memberId === member.id && seat.standby)).find(Boolean);
	return { memberId: member.id, place: { kind: "lounge" }, state: standby?.state ?? "free", doing: standby?.doing, standby: Boolean(standby), holdsPen: false, next: false };
}

/**
 * Whom the pen goes to next on a job someone holds it on: the member of its first pending task who is idle on it and
 * not holding another job's pen (Edge-Kickoff-Row2's QA, while the Builder edits Dark mode).
 */
function nextWriter(job: CrewJob, running: readonly CrewJob[]): string | undefined {
	if (!job.pen) return undefined;
	const busy = new Set(running.flatMap((other) => other.pen ?? []));
	for (const task of job.tasks) {
		const seat = task.state === "pending" && task.assigneeId && !busy.has(task.assigneeId) ? liveSeat(job, task.assigneeId) : undefined;
		if (seat?.state === "idle") return seat.memberId;
	}
	return undefined;
}

/** The member's place in a job on the floor: its island's head or one of its desks, or the glass room. Undefined past the island's desks. */
function placeAt(job: CrewJob, memberId: string, captainId: string | undefined, floor: FloorJobs): FloorPlace | undefined {
	const slot = floor.slotOf.get(job.id);
	if (slot !== undefined) {
		if (memberId === captainId) return { kind: "island", jobId: job.id, slot, desk: "head" };
		const desk = floor.desksOf.get(job.id)!.indexOf(memberId);
		return desk >= 0 ? { kind: "island", jobId: job.id, slot, desk } : undefined;
	}
	// The only other placed job is the room's.
	return { kind: "room", jobId: job.id, at: memberId === captainId && floor.roomJob?.phase === "planning" ? "screen" : "table" };
}

function stepMark(task: CrewTask): StepMark {
	return task.state === "done" ? "done" : task.state === "in_progress" ? "now" : "todo";
}

function sticky(task: CrewTask): FloorSticky {
	return {
		taskId: task.id,
		title: task.title,
		assigneeId: task.assigneeId,
		column: task.state === "done" ? "done" : task.state === "in_progress" ? "doing" : "todo",
	};
}

function screenRow(job: CrewJob, members: readonly CrewMember[], captainId: string | undefined, slotOf: Map<string, number>): FloorScreenRow {
	return {
		jobId: job.id,
		title: job.title,
		faces: rowFaces(job, members, captainId),
		status: job.phase as FloorScreenRow["status"],
		steps: job.phase === "running" ? job.tasks.map(stepMark) : [],
		faded: job.phase === "running" && !slotOf.has(job.id),
	};
}

function rowFaces(job: CrewJob, members: readonly CrewMember[], captainId: string | undefined): string[] {
	const known = new Set(members.map((member) => member.id));
	const assignees = job.tasks.map((task) => task.assigneeId).filter((id): id is string => Boolean(id) && known.has(id!));
	const rest = assignees.length > 0 ? assignees : members.filter((member) => liveSeat(job, member.id)).map((member) => member.id);
	const faces = [...new Set([...(captainId && liveSeat(job, captainId) ? [captainId] : []), ...rest])];
	return faces.slice(0, MAX_FACES);
}
