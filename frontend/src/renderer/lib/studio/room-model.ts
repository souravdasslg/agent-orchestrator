// Fork addition (Crew). What the Studio's room shows for one crew session,
// decided from the session alone. Where someone is says how they are doing: at
// a desk they are on the session, in the meeting room they are planning it, at
// your desk they need you, and in the lounge they have not been called in.
import type { CrewJob, CrewMember, CrewTask } from "../../types/crew";
import { captainOf, type CrewSeatActivity, isOpenJob, resolveStepOwnerId } from "../crew/crew-jobs";
import { type CrewMark, crewRunFacts, crewSeatMark } from "../crew/crew-next-step";
import { desksFor, isSeated, LOUNGE, MEETING_SEATS, PRESENTER, type RoomDesk, type RoomSpot, SOFA_SEATS, YOUR_DESK } from "./room-plan";

export type RoomPose = "type" | "read" | "sit" | "rest" | "stand" | "ask" | "present";

export interface RoomPerson {
	memberId: string;
	mark: CrewMark;
	/** Undefined once every place is taken: the crew row still lists them. */
	spot?: RoomSpot;
	pose: RoomPose;
	holdsPen: boolean;
	/** Another open session they are at work on. */
	elsewhere?: string;
}

export interface RoomTask {
	id: string;
	title: string;
	column: "todo" | "doing" | "done";
	ownerId?: string;
}

/** A desk in the room and the member it belongs to. */
export interface OwnedDesk {
	desk: RoomDesk;
	ownerId?: string;
}

export interface RoomModel {
	/** The whole crew, in roster order. */
	people: RoomPerson[];
	desks: OwnedDesk[];
	tasks: RoomTask[];
}

const COLUMN: Record<CrewTask["state"], RoomTask["column"]> = { pending: "todo", in_progress: "doing", done: "done" };

function roomTasks(job: CrewJob | undefined, crew: readonly CrewMember[]): RoomTask[] {
	if (!job) return [];
	// A step with no owner still names its member in most plans ("QA runs the checks").
	const ownerOf = (title: string, assigneeId?: string) => assigneeId ?? resolveStepOwnerId(undefined, title, crew);
	if (job.tasks.length > 0) return job.tasks.map((task) => ({ id: task.id, title: task.title, column: COLUMN[task.state], ownerId: ownerOf(task.title, task.assigneeId) }));
	return (job.plan?.steps ?? []).map((title, index) => ({ id: `step-${index}`, title, column: "todo", ownerId: ownerOf(title) }));
}

function deskPose(mark: CrewMark, member: CrewMember, stopped: boolean): RoomPose {
	if (mark === "waiting") return "ask";
	if (mark === "working") return member.access === "writes" || member.role === "captain" ? "type" : "read";
	return stopped && mark !== "done" ? "rest" : "sit";
}

/**
 * Gives everyone a desk of their own while there are enough, so nobody moves when someone else comes in. Whoever is
 * left over borrows one from someone who doesn't need theirs now. The first desk is never lent.
 */
export function assignDesks(desks: readonly RoomDesk[], firstId: string | undefined, others: readonly string[], needsDesk: ReadonlySet<string>): OwnedDesk[] {
	const owners: Array<string | undefined> = [firstId, ...others.slice(0, desks.length - 1)];
	for (const guest of others.slice(desks.length - 1).filter((id) => needsDesk.has(id))) {
		const free = owners.findIndex((owner, index) => index > 0 && !(owner && needsDesk.has(owner)));
		if (free < 0) break;
		owners[free] = guest;
	}
	return desks.map((desk, index) => ({ desk, ownerId: owners[index] }));
}

/** Hands out places: the first of `from` that nobody has yet. */
export function placeTaker(): (from: readonly RoomSpot[]) => RoomSpot | undefined {
	const taken = new Set<string>();
	return (from) => {
		const spot = from.find(({ id }) => !taken.has(id));
		if (spot) taken.add(spot.id);
		return spot;
	};
}

export function buildRoom(job: CrewJob | undefined, crew: readonly CrewMember[], activity: readonly CrewSeatActivity[], elsewhere: ReadonlyMap<string, string> = new Map()): RoomModel {
	const captainId = captainOf(crew)?.id;
	const facts = job ? crewRunFacts(job, activity) : undefined;
	const asking = new Set(facts?.asking);
	const seatOf = new Map(activity.map((item) => [item.seat.memberId, item]));
	const onSession = new Set(activity.filter(({ seat }) => !seat.standby).map(({ seat }) => seat.memberId));
	const desks = assignDesks(desksFor(crew.length), captainId, crew.flatMap(({ id }) => (id === captainId ? [] : [id])), onSession);
	const planning = job?.phase === "planning" || job?.phase === "awaiting_approval";
	const stopped = Boolean(facts && job && isOpenJob(job) && facts.working.length === 0);

	const take = placeTaker();
	const people = crew.map((member): RoomPerson => {
		const seat = seatOf.get(member.id);
		const holdsPen = job?.phase === "running" && job.pen === member.id;
		const base = { memberId: member.id, holdsPen, ...(elsewhere.has(member.id) ? { elsewhere: elsewhere.get(member.id) } : {}) };
		if (!seat || !onSession.has(member.id)) return { ...base, mark: "off", pose: "sit" };
		const needsUser = asking.has(member.id) || (job?.phase === "awaiting_approval" && member.id === captainId);
		const mark = needsUser ? "waiting" : crewSeatMark(seat);
		if (asking.has(member.id)) {
			const spot = take(YOUR_DESK);
			if (spot) return { ...base, mark, spot, pose: "ask" };
		}
		if (planning && member.id === captainId) return { ...base, mark, spot: PRESENTER, pose: "present" };
		const meeting = planning ? take(MEETING_SEATS) : undefined;
		if (meeting) return { ...base, mark, spot: meeting, pose: "sit" };
		const own = desks.find(({ ownerId }) => ownerId === member.id);
		if (own) return { ...base, mark, spot: own.desk.spot, pose: deskPose(mark, member, stopped) };
		return { ...base, mark, spot: take(SOFA_SEATS), pose: mark === "working" ? "type" : "sit" };
	});
	// The lounge fills last, so a member on the session is never left without a place by one who is not.
	for (const person of people) {
		if (person.mark !== "off") continue;
		person.spot = take(LOUNGE);
		if (person.spot && !isSeated(person.spot)) person.pose = "stand";
	}
	return { people, desks, tasks: roomTasks(job, crew) };
}
