// Fork addition (Crew). What the Studio floor shows, decided from the
// project's crew jobs and members alone: which job sits at which island,
// which job is in the glass room, where each member stands, and what the
// big screen and the wall list. Places are logical here; floor-layout.ts
// turns them into grid points. The rules follow the approved floor boards.
import type { CrewJob, CrewMember, CrewSeat, CrewSeatState, CrewTask } from "../../types/crew";
import { isOpenJob } from "../crew/crew-jobs";
import { ISLAND_SLOTS } from "./floor-layout";

/** Where a member stands: at a desk of an island, in the glass room, at your desk with a plan, or in the lounge. */
export type FloorPlace =
	| { kind: "island"; jobId: string; slot: number; desk: "head" | number }
	| { kind: "room"; jobId: string; at: "screen" | "table" }
	| { kind: "yourDesk"; jobId: string }
	| { kind: "lounge" };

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
	/** One desk per other member with a seat, in roster order. */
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
	/** A running job without an island: the row ends in a +1. */
	offFloor: boolean;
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
	screen: FloorScreenRow[];
	/** The tasks of the job at the first island, on the wall board. */
	stickies: FloorSticky[];
	/** The foosball table is out until the floor holds three islands. */
	foosball: boolean;
	/** No open job: the footer offers Start a job in place of the composer. */
	startJob: boolean;
}

const MAX_FACES = 3;

const byNewest = (a: CrewJob, b: CrewJob) => b.createdAt.localeCompare(a.createdAt);
const byOldest = (a: CrewJob, b: CrewJob) => a.createdAt.localeCompare(b.createdAt);

/**
 * The floor for a project's jobs and crew. Pass the last floor so a running
 * job keeps its island while it runs; without one, islands go oldest first.
 */
export function buildFloor(jobs: readonly CrewJob[], members: readonly CrewMember[], previous?: FloorModel): FloorModel {
	const open = jobs.filter(isOpenJob);
	const captainId = members.find((member) => member.role === "captain")?.id;
	const slotOf = assignSlots(open.filter((job) => job.phase === "running").sort(byOldest), members, captainId, previous);
	const roomJob = open.filter((job) => job.phase === "planning" || job.phase === "awaiting_approval").sort(byNewest)[0];
	const planJob = open.filter((job) => job.phase === "awaiting_approval").sort(byNewest)[0];
	// Jobs that hold a place on the floor, newest first: a member on any other job has nowhere there to stand.
	const placed = open.filter((job) => slotOf.has(job.id) || job.id === roomJob?.id).sort(byNewest);

	const people = members.map((member) => placePerson(member, members, captainId, placed, planJob, roomJob, slotOf));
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
			desks: seated.filter((member) => member.id !== captainId).map((member) => desk(member.id, jobId)),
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
	return {
		islands,
		room,
		planJobId: planJob?.id,
		people,
		screen: screenRows(open, members, captainId, slotOf),
		stickies: firstIsland ? firstIsland.tasks.map(sticky) : [],
		foosball: islands.length < ISLAND_SLOTS.length,
		startJob: open.length === 0,
	};
}

/** The members with a seat on the job, standby included (their desk waits for them), in roster order. */
function seatedMembers(job: CrewJob, members: readonly CrewMember[]): CrewMember[] {
	return members.filter((member) => job.seats.some((seat) => seat.memberId === member.id));
}

function desksNeeded(job: CrewJob, members: readonly CrewMember[], captainId: string | undefined): number {
	return seatedMembers(job, members).filter((member) => member.id !== captainId).length;
}

/** Running jobs, oldest first, keep the slot they had and otherwise take the first free slot their desks fit. */
function assignSlots(running: CrewJob[], members: readonly CrewMember[], captainId: string | undefined, previous: FloorModel | undefined): Map<string, number> {
	const fits = (job: CrewJob, slot: number) => desksNeeded(job, members, captainId) <= ISLAND_SLOTS[slot].desks;
	const taken = new Map<string, number>();
	const used = new Set<number>();
	for (const island of previous?.islands ?? []) {
		const job = running.find((candidate) => candidate.id === island.jobId);
		if (job && fits(job, island.slot) && !used.has(island.slot)) {
			taken.set(job.id, island.slot);
			used.add(island.slot);
		}
	}
	for (const job of running) {
		if (taken.has(job.id)) continue;
		const slot = ISLAND_SLOTS.findIndex((_, index) => !used.has(index) && fits(job, index));
		if (slot < 0) continue;
		taken.set(job.id, slot);
		used.add(slot);
	}
	return taken;
}

function liveSeat(job: CrewJob, memberId: string): CrewSeat | undefined {
	return job.seats.find((seat) => seat.memberId === memberId && !seat.standby);
}

/**
 * Each member once, at the first of: the Captain of a plan waiting for a yes,
 * at your desk; the pen holder, at their island; a working seat, newest job
 * first; any seat, newest job first; else the lounge.
 */
function placePerson(member: CrewMember, members: readonly CrewMember[], captainId: string | undefined, placed: CrewJob[], planJob: CrewJob | undefined, roomJob: CrewJob | undefined, slotOf: Map<string, number>): FloorPerson {
	const at = (job: CrewJob, seat: CrewSeat): FloorPerson => ({
		memberId: member.id,
		place: placeAt(job, member.id, members, captainId, roomJob, slotOf),
		state: seat.state,
		doing: seat.doing,
		standby: false,
		holdsPen: job.pen === member.id,
	});
	if (planJob && member.id === captainId) {
		const seat = liveSeat(planJob, member.id);
		if (seat) return { memberId: member.id, place: { kind: "yourDesk", jobId: planJob.id }, state: seat.state, doing: seat.doing, standby: false, holdsPen: false };
	}
	const penJob = placed.find((job) => slotOf.has(job.id) && job.pen === member.id && liveSeat(job, member.id));
	if (penJob) return at(penJob, liveSeat(penJob, member.id)!);
	const working = placed.find((job) => liveSeat(job, member.id)?.state === "working");
	if (working) return at(working, liveSeat(working, member.id)!);
	const any = placed.find((job) => liveSeat(job, member.id));
	if (any) return at(any, liveSeat(any, member.id)!);
	const standby = placed.map((job) => job.seats.find((seat) => seat.memberId === member.id && seat.standby)).find(Boolean);
	return { memberId: member.id, place: { kind: "lounge" }, state: standby?.state ?? "free", doing: standby?.doing, standby: Boolean(standby), holdsPen: false };
}

function placeAt(job: CrewJob, memberId: string, members: readonly CrewMember[], captainId: string | undefined, roomJob: CrewJob | undefined, slotOf: Map<string, number>): FloorPlace {
	const slot = slotOf.get(job.id);
	if (slot !== undefined) {
		if (memberId === captainId) return { kind: "island", jobId: job.id, slot, desk: "head" };
		const others = seatedMembers(job, members).filter((member) => member.id !== captainId);
		return { kind: "island", jobId: job.id, slot, desk: others.findIndex((member) => member.id === memberId) };
	}
	// The only other placed job is the room's.
	return { kind: "room", jobId: job.id, at: memberId === captainId && roomJob?.phase === "planning" ? "screen" : "table" };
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
		offFloor: job.phase === "running" && !slotOf.has(job.id),
	}));
}

function rowFaces(job: CrewJob, members: readonly CrewMember[], captainId: string | undefined): string[] {
	const known = new Set(members.map((member) => member.id));
	const assignees = job.tasks.map((task) => task.assigneeId).filter((id): id is string => Boolean(id) && known.has(id!));
	const rest = assignees.length > 0 ? assignees : members.filter((member) => liveSeat(job, member.id)).map((member) => member.id);
	const faces = [...new Set([...(captainId && liveSeat(job, captainId) ? [captainId] : []), ...rest])];
	return faces.slice(0, MAX_FACES);
}
