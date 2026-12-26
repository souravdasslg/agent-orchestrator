// Fork addition (Crew). The few rules about a job that the screens and the
// engine share: which jobs are still open, who is on one, and which to open.
import type { PlanDetail, PlanStepStatus, PlanTimedStep } from "../plans/plans-types";
import { planIdFor } from "../plans/plans-keys";
import type { CrewJob, CrewMember, CrewRoomMessage, CrewSeat } from "../../types/crew";
import type { WorkspaceSession } from "../../types/workspace";
import { isSessionRowWorking } from "../session-presentation";

/** Planning, waiting for the user's yes, or at work. */
export function isOpenJob(job: Pick<CrewJob, "phase">): boolean {
	return job.phase === "planning" || job.phase === "awaiting_approval" || job.phase === "running";
}

export type CrewRunState = "active" | "stillRunning" | "paused" | "closed";

export function crewRunState(job: Pick<CrewJob, "phase" | "pausedAt">, working: boolean): CrewRunState {
	if (!isOpenJob(job)) return "closed";
	if (!job.pausedAt) return "active";
	return working ? "stillRunning" : "paused";
}

export interface CrewSeatActivity {
	seat: CrewSeat;
	live?: WorkspaceSession;
	working: boolean;
	/** Holds the pen and is at work: what every crew screen calls "editing". */
	editing: boolean;
	run: CrewRunState;
}

export function crewSeatActivity(
	job: Pick<CrewJob, "phase" | "pausedAt" | "pen" | "seats">,
	sessionsById?: ReadonlyMap<string, WorkspaceSession>,
): CrewSeatActivity[] {
	return job.seats.map((seat) => crewSeatActivityOf(job, seat, seat.sessionId ? sessionsById?.get(seat.sessionId) : undefined));
}

export function crewSeatActivityOf(
	job: Pick<CrewJob, "phase" | "pausedAt" | "pen">,
	seat: CrewSeat,
	live: WorkspaceSession | undefined,
): CrewSeatActivity {
	const working = live ? isSessionRowWorking(live) : seat.state === "working";
	const run = crewRunState(job, working);
	return { seat, live, working, run, editing: run === "active" && working && job.pen === seat.memberId };
}

const rosterMaps = new WeakMap<object, ReadonlyMap<string, unknown>>();

export function membersById<Member extends Pick<CrewMember, "id">>(members: readonly Member[]): ReadonlyMap<string, Member> {
	let byId = rosterMaps.get(members) as ReadonlyMap<string, Member> | undefined;
	if (!byId) {
		byId = new Map(members.map((member) => [member.id, member]));
		rosterMaps.set(members, byId);
	}
	return byId;
}

/** The member's name, or the id where the roster does not have them. */
export function memberName(byId: ReadonlyMap<string, Pick<CrewMember, "name">>, id: string): string {
	return byId.get(id)?.name ?? id;
}

export function seatLastActivityAt(seat: CrewSeat, live: WorkspaceSession | undefined): string | undefined {
	return seat.lastActivityAt ?? live?.activity?.lastActivityAt;
}

/** The members with a seat on the job, in roster order; those called in later are left out. */
export function membersOnJob<Member extends Pick<CrewMember, "id">>(job: Pick<CrewJob, "seats">, members: readonly Member[]): Member[] {
	return members.filter((member) => job.seats.some((seat) => seat.memberId === member.id && !seat.standby));
}

/** Who takes the pen after `memberId`: a writer waiting for it, else one still at work, else any other writer. */
export function nextWriterFor(job: Pick<CrewJob, "seats">, memberId: string, members: readonly CrewMember[]): CrewMember | undefined {
	const candidates = job.seats.flatMap((seat) => {
		if (seat.standby || seat.memberId === memberId) return [];
		const member = members.find((m) => m.id === seat.memberId);
		return member?.access === "writes" ? [{ seat, member }] : [];
	});
	return (
		candidates.find(({ seat }) => seat.waiting?.kind === "pen") ??
		candidates.find(({ seat }) => seat.state !== "done") ??
		candidates[0]
	)?.member;
}

export function captainOf<Member extends Pick<CrewMember, "role">>(members: readonly Member[]): Member | undefined {
	return members.find((member) => member.role === "captain");
}

/** The member id assigned to the task matching a plan step's title, if any. */
export function stepAssignee(job: Pick<CrewJob, "tasks">, step: string): string | undefined {
	return job.tasks.find((task) => task.title === step)?.assigneeId;
}

/** Resolves the owner of a plan step: exact task match first, then member name match in step prose. */
export function resolveStepOwnerId(
	job: Pick<CrewJob, "tasks"> | undefined,
	step: string,
	members: readonly Pick<CrewMember, "id" | "name">[] | undefined,
): string | undefined {
	if (job) {
		const fromTask = stepAssignee(job, step);
		if (fromTask) return fromTask;
	}
	if (!members || members.length === 0) return undefined;
	const lower = step.trim().toLowerCase();
	for (const member of members) {
		const name = member.name.trim().toLowerCase();
		if (!name) continue;
		if (lower === name || lower.startsWith(`${name} `) || lower.startsWith(`${name}:`) || lower.startsWith(`${name},`)) {
			return member.id;
		}
	}
	for (const member of members) {
		const name = member.name.trim().toLowerCase();
		if (!name) continue;
		const pattern = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
		if (pattern.test(step)) return member.id;
	}
	return undefined;
}

/** The next member waiting for the active editor to hand over editing, if any. */
export function nextEditorMemberId(job: Pick<CrewJob, "pen" | "seats">): string | undefined {
	if (job.pen) {
		const afterHolder = job.seats.find((seat) => seat.waiting?.kind === "pen" && seat.waiting.afterMemberId === job.pen);
		if (afterHolder) return afterHolder.memberId;
	}
	return job.seats.find((seat) => seat.waiting?.kind === "pen")?.memberId;
}

/** Filters room messages to those directly involving one crew member. */
export function crewMemberMessages(
	messages: readonly CrewRoomMessage[],
	memberId: string,
): CrewRoomMessage[] {
	return messages.filter((message) => {
		if (message.author.kind === "member" && message.author.memberId === memberId) return true;
		if (message.mentions.includes(memberId)) return true;
		if (message.handoff?.toId === memberId) return true;
		return false;
	});
}

/** Builds a fallback PlanDetail from a crew session's plan and tasks when the Plans query has not populated it. */
export function crewJobPlanDetail(
	job: CrewJob,
	members: readonly CrewMember[],
	projectName: string,
): PlanDetail | undefined {
	const rawSteps = job.plan?.steps ?? [];
	const byId = membersById(members);
	const stateMap: Record<CrewJob["tasks"][number]["state"], PlanStepStatus> = {
		pending: "pending",
		in_progress: "in_progress",
		done: "completed",
	};

	const toFace = (member: CrewMember) => ({
		id: member.id,
		name: member.name,
		look: member.look,
		role: member.role,
	});

	const steps: PlanTimedStep[] =
		job.tasks.length > 0
			? job.tasks.map((task, idx) => {
					const owner = task.assigneeId ? byId.get(task.assigneeId) : undefined;
					return {
						index: idx + 1,
						text: task.title,
						status: stateMap[task.state],
						addedAtRevision: 1,
						taskId: task.id,
						...(owner ? { owner: toFace(owner), penHolder: job.pen === owner.id } : {}),
					};
				})
			: rawSteps.map((text, idx) => {
					const ownerId = resolveStepOwnerId(job, text, members);
					const owner = ownerId ? byId.get(ownerId) : undefined;
					return {
						index: idx + 1,
						text,
						status: "pending" as const,
						addedAtRevision: 1,
						...(owner ? { owner: toFace(owner), penHolder: job.pen === owner.id } : {}),
					};
				});

	if (steps.length === 0) return undefined;
	const done = steps.filter((step) => step.status === "completed").length;
	const state =
		job.phase === "awaiting_approval"
			? "waiting"
			: job.phase === "done" || job.phase === "cancelled"
				? "finished"
				: "running";
	const penMember = job.pen ? byId.get(job.pen) : undefined;

	return {
		id: planIdFor("crew", job.id),
		source: "crew",
		state,
		title: job.title,
		projectId: job.projectId,
		projectName,
		jobId: job.id,
		done,
		total: steps.length,
		revision: 1,
		startedAt: job.plan?.approvedAt ?? job.createdAt,
		updatedAt: job.updatedAt,
		approvedAt: job.plan?.approvedAt,
		stepStates: steps.map((step) => step.status),
		steps,
		revisions: [],
		faces: membersOnJob(job, members).map(toFace),
		...(penMember ? { pen: toFace(penMember) } : {}),
	};
}

/** Loaded rooms by job id, each oldest first; a room still loading is undefined. */
export type CrewRooms = ReadonlyMap<string, readonly CrewRoomMessage[] | undefined>;

/** The sequence of a room's newest message: 0 for an empty or unloaded room. */
export function newestIn(room: readonly CrewRoomMessage[] | undefined): number {
	return room?.at(-1)?.sequence ?? 0;
}

/** A loaded room lacks a message its job reports (`latestSequence`). */
export function roomLags(room: readonly CrewRoomMessage[] | undefined, latestSequence: number): boolean {
	return !!room && newestIn(room) < latestSequence;
}

/** Of a project's jobs, newest first: the one waiting for the user's yes, else the newest open one, else the newest. */
export function jobToOpen(jobs: readonly CrewJob[]): CrewJob | undefined {
	return jobs.find((job) => job.phase === "awaiting_approval") ?? jobs.find(isOpenJob) ?? jobs[0];
}
