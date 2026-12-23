// Fork addition (Crew). Crew sessions for the Studio's tests.
import type { CrewJob, CrewMember, CrewSeat, CrewSeatState, CrewTask } from "../types/crew";
import { DEFAULT_CREW } from "../lib/crew/crew-fixtures";

export const crewMember = (id: string, name: string): CrewMember => ({ id, name, role: "member", look: "gold.planner", description: "", instructions: "", callWhen: [], access: "reads" });

/** The default six and as many more as it takes. */
export function crewOf(size: number): CrewMember[] {
	return [...DEFAULT_CREW, ...Array.from({ length: Math.max(0, size - DEFAULT_CREW.length) }, (_, index) => crewMember(`extra-${index + 1}`, `Extra ${index + 1}`))].slice(0, size);
}

export type SeatSpec = CrewSeatState | Partial<CrewSeat>;

/** A session created on day `day` of December, with one seat per entry. */
export function crewJob(id: string, phase: CrewJob["phase"], day: number, seats: Record<string, SeatSpec>, extra: Partial<CrewJob> = {}): CrewJob {
	const stamp = `2026-12-0${day}T10:00:00.000Z`;
	return {
		id,
		projectId: "ao-demo",
		title: id,
		input: { text: id, links: [] },
		phase,
		seats: Object.entries(seats).map(([memberId, spec]) => ({ memberId, ...(typeof spec === "string" ? { state: spec } : { state: "idle" as const, ...spec }) })),
		tasks: [],
		branch: `crew/${id}`,
		latestSequence: 0,
		createdAt: stamp,
		updatedAt: stamp,
		...extra,
	};
}

export function crewTasks(jobId: string, list: Array<[title: string, assigneeId: string | undefined, state: CrewTask["state"]]>): CrewTask[] {
	return list.map(([title, assigneeId, state], index) => ({ id: `${jobId}-t${index}`, jobId, title, assigneeId, state, updatedAt: "2026-12-01T10:00:00.000Z" }));
}
