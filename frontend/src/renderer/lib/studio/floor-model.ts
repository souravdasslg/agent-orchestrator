// Fork addition (Crew). What the Studio floor shows, decided from the
// project's crew jobs and members alone: which job sits at which island,
// which job is in the glass room, where each member stands, and what the
// big screen and the wall list. Places are logical here; floor-layout.ts
// turns them into grid points. The rules follow the approved floor boards.
import type { CrewJob, CrewMember, CrewSeat, CrewSeatState, CrewTask } from "../../types/crew";
import { isOpenJob } from "../crew/crew-jobs";
import { FIRST_ROW, ISLAND_SLOTS } from "./floor-layout";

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
	place: FloorPlace;
	/** The state of the seat at their place; a member in the lounge with no seat anywhere is free. */
	state: CrewSeatState | "free";
	doing?: string;
	/** Named in a plan but called in later. */
	standby: boolean;
	holdsPen: boolean;
}

/** Whether a desk's owner sits at it, is somewhere else on the floor (their face shows faded), or is in the lounge (it waits empty). */
export type DeskOccupant = "here" | "away" | "empty";

export interface FloorDesk {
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

export interface FloorRoom {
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

/**
 * The floor for a project's jobs and crew. Pass the last floor so a running
 * job keeps its island while it runs; without one, islands go oldest first.
 */
export function buildFloor(jobs: readonly CrewJob[], members: readonly CrewMember[], previous?: FloorModel): FloorModel {
	const open = jobs.filter(isOpenJob);
	const captainId = members.find((member) => member.role === "captain")?.id;
	const running = open.filter((job) => job.phase === "running");
	const { slotOf, slotFree } = assignSlots([...running].sort(byOldest), members, captainId, previous);
	const roomJob = open.filter((job) => job.phase === "planning" || job.phase === "awaiting_approval").sort(byNewest)[0];
	const planJob = open.filter((job) => job.phase === "awaiting_approval").sort(byNewest)[0];
	const floor: FloorJobs = {
		placed: open.filter((job) => slotOf.has(job.id) || job.id === roomJob?.id).sort(byNewest),
		running: running.sort(byNewest),
		planJob,
		roomJob,
		slotOf,
	};

	const people = members.map((member) => placePerson(member, members, captainId, floor));
	const placeOf = new Map(people.map((person) => [person.memberId, person.place]));
	const desk = (memberId: string, jobId: string): FloorDesk => {
		const place = placeOf.get(memberId);
		if (!place || place.kind === "lounge") return { memberId, occupant: "empty" };
		return { memberId, occupant: place.kind === "island" && place.jobId === jobId ? "here" : "away" };
	};

	const islands: FloorIsland[] = [...slotOf].map(([jobId, slot]) => {
		const job = open.find((candidate) => candidate.id === jobId)!;
		const seated = seatedMembers(job, members);
		return {
			jobId,
			slot,
			head: captainId && seated.some((member) => member.id === captainId) ? desk(captainId, jobId) : undefined,
			desks: deskMembers(job, members, captainId, slot).map((member) => desk(member.id, jobId)),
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
	const rows = screenRows(open, members, captainId, slotOf);
	return {
		islands,
		room,
		planJobId: planJob?.id,
		people,
		screen: rows.slice(0, SCREEN_ROWS),
		screenMore: Math.max(0, rows.length - SCREEN_ROWS),
		stickies: firstIsland ? firstIsland.tasks.map(sticky) : [],
		foosball: slotFree,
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
}

/** The members with a seat on the job, standby included (their desk waits for them), in roster order. */
function seatedMembers(job: CrewJob, members: readonly CrewMember[]): CrewMember[] {
	return members.filter((member) => job.seats.some((seat) => seat.memberId === member.id));
}

function otherMembers(job: CrewJob, members: readonly CrewMember[], captainId: string | undefined): CrewMember[] {
	return seatedMembers(job, members).filter((member) => member.id !== captainId);
}

/** The members with a desk at the job's island, in roster order: the first ones, as many as it has desks. */
function deskMembers(job: CrewJob, members: readonly CrewMember[], captainId: string | undefined, slot: number): CrewMember[] {
	return otherMembers(job, members, captainId).slice(0, ISLAND_SLOTS[slot].desks);
}

const MOST_DESKS = Math.max(...ISLAND_SLOTS.map((slot) => slot.desks));

/**
 * Running jobs, oldest first, keep the slot they had and otherwise take the
 * first free slot their desks fit; a slot is free while nothing stands on
 * any of its places. A job with more members than any island has desks fits
 * only the first row, with that row's desks.
 */
function assignSlots(running: CrewJob[], members: readonly CrewMember[], captainId: string | undefined, previous: FloorModel | undefined): { slotOf: Map<string, number>; slotFree: boolean } {
	const fits = (job: CrewJob, slot: number) => {
		const desks = otherMembers(job, members, captainId).length;
		return desks <= ISLAND_SLOTS[slot].desks || (desks > MOST_DESKS && slot === FIRST_ROW);
	};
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
	return { slotOf, slotFree: ISLAND_SLOTS.some((_, slot) => free(slot)) };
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
function placePerson(member: CrewMember, members: readonly CrewMember[], captainId: string | undefined, floor: FloorJobs): FloorPerson {
	const seated = (job: CrewJob, place: FloorPlace): FloorPerson => {
		const seat = liveSeat(job, member.id)!;
		return { memberId: member.id, place, state: seat.state, doing: seat.doing, standby: false, holdsPen: place.kind !== "yourDesk" && job.pen === member.id };
	};
	/** The first job, by the first test it passes, where the member has a live seat and a place. */
	const firstOf = (jobs: CrewJob[], place: (job: CrewJob) => FloorPlace | undefined, ...tests: Array<(job: CrewJob) => boolean>) => {
		for (const test of tests) {
			for (const job of jobs) {
				const at = liveSeat(job, member.id) && test(job) ? place(job) : undefined;
				if (at) return seated(job, at);
			}
		}
		return undefined;
	};
	const { planJob, slotOf } = floor;
	if (planJob && member.id === captainId && liveSeat(planJob, member.id)) return seated(planJob, { kind: "yourDesk", jobId: planJob.id });
	const holdsPen = (job: CrewJob) => job.pen === member.id;
	const working = (job: CrewJob) => liveSeat(job, member.id)?.state === "working";
	const any = () => true;
	const onFloor = firstOf(floor.placed, (job) => placeAt(job, member.id, members, captainId, floor), (job) => slotOf.has(job.id) && holdsPen(job), working, any);
	if (onFloor) return onFloor;
	const fromSofa = firstOf(floor.running, (job) => ({ kind: "lounge", jobId: job.id }), holdsPen, working, any);
	if (fromSofa) return fromSofa;
	const standby = floor.placed.map((job) => job.seats.find((seat) => seat.memberId === member.id && seat.standby)).find(Boolean);
	return { memberId: member.id, place: { kind: "lounge" }, state: standby?.state ?? "free", doing: standby?.doing, standby: Boolean(standby), holdsPen: false };
}

/** The member's place in a job on the floor: its island's head or one of its desks, or the glass room. Undefined past the island's desks. */
function placeAt(job: CrewJob, memberId: string, members: readonly CrewMember[], captainId: string | undefined, floor: FloorJobs): FloorPlace | undefined {
	const slot = floor.slotOf.get(job.id);
	if (slot !== undefined) {
		if (memberId === captainId) return { kind: "island", jobId: job.id, slot, desk: "head" };
		const desk = deskMembers(job, members, captainId, slot).findIndex((member) => member.id === memberId);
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

/** Running jobs oldest first, then the ones being planned or waiting for a yes, oldest first. */
function screenRows(open: CrewJob[], members: readonly CrewMember[], captainId: string | undefined, slotOf: Map<string, number>): FloorScreenRow[] {
	const running = open.filter((job) => job.phase === "running").sort(byOldest);
	const planning = open.filter((job) => job.phase !== "running").sort(byOldest);
	return [...running, ...planning].map((job) => ({
		jobId: job.id,
		title: job.title,
		faces: rowFaces(job, members, captainId),
		status: job.phase as FloorScreenRow["status"],
		steps: job.phase === "running" ? job.tasks.map(stepMark) : [],
		faded: job.phase === "running" && !slotOf.has(job.id),
	}));
}

function rowFaces(job: CrewJob, members: readonly CrewMember[], captainId: string | undefined): string[] {
	const known = new Set(members.map((member) => member.id));
	const assignees = job.tasks.map((task) => task.assigneeId).filter((id): id is string => Boolean(id) && known.has(id!));
	const rest = assignees.length > 0 ? assignees : members.filter((member) => liveSeat(job, member.id)).map((member) => member.id);
	const faces = [...new Set([...(captainId && liveSeat(job, captainId) ? [captainId] : []), ...rest])];
	return faces.slice(0, MAX_FACES);
}
