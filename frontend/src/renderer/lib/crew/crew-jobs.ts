// Fork addition (Crew). The few rules about a job that the screens and the
// engine share: which jobs are still open, who is on one, and which to open.
import type { CrewJob, CrewMember } from "../../types/crew";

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

/** Of a project's jobs, newest first: the one waiting for the user's yes, else the newest open one, else the newest. */
export function jobToOpen(jobs: readonly CrewJob[]): CrewJob | undefined {
	return jobs.find((job) => job.phase === "awaiting_approval") ?? jobs.find(isOpenJob) ?? jobs[0];
}
