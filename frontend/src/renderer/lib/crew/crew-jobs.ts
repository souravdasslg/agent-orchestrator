// Fork addition (Crew). The few rules about a job that the screens and the
// engine share: which jobs are still open, who is on one, and which to open.
import type { CrewJob, CrewMember, CrewRoomMessage } from "../../types/crew";

/** Planning, waiting for the user's yes, or at work. */
export function isOpenJob(job: Pick<CrewJob, "phase">): boolean {
	return job.phase === "planning" || job.phase === "awaiting_approval" || job.phase === "running";
}

/** The members with a seat on the job, in roster order; those called in later are left out. */
export function membersOnJob<Member extends Pick<CrewMember, "id">>(job: Pick<CrewJob, "seats">, members: readonly Member[]): Member[] {
	return members.filter((member) => job.seats.some((seat) => seat.memberId === member.id && !seat.standby));
}

export function captainOf<Member extends Pick<CrewMember, "role">>(members: readonly Member[]): Member | undefined {
	return members.find((member) => member.role === "captain");
}

/** The member id assigned to the task matching a plan step's title, if any. */
export function stepAssignee(job: Pick<CrewJob, "tasks">, step: string): string | undefined {
	return job.tasks.find((task) => task.title === step)?.assigneeId;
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
