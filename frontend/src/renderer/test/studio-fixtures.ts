// Fork addition (Crew). Jobs and crews for the Studio floor's tests, in the
// shapes the approved floor boards show.
import type { CrewJob, CrewMember, CrewSeat, CrewSeatState, CrewTask } from "../types/crew";
import { DEFAULT_CREW } from "../lib/crew/crew-fixtures";

export const crewMember = (id: string, name: string): CrewMember => ({ id, name, role: "member", look: "gold.planner", description: "", instructions: "", callWhen: [], access: "reads" });

const [captain, designer, builder, qa, reviewer] = DEFAULT_CREW;
/** The boards' crew: the PM sits first at the island, then the five defaults' members. */
export const BOARD_CREW: CrewMember[] = [captain, crewMember("pm", "PM"), designer, builder, qa, reviewer];
/** The busy board's crew of eight, with two members of its own. */
export const BUSY_CREW: CrewMember[] = [...BOARD_CREW, crewMember("writer", "Writer"), crewMember("data", "Data")];

export type SeatSpec = CrewSeatState | Partial<CrewSeat>;

/** A job created on day `day` of December, with one seat per entry. */
export function floorJob(id: string, phase: CrewJob["phase"], day: number, seats: Record<string, SeatSpec>, extra: Partial<CrewJob> = {}): CrewJob {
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

export function floorTasks(jobId: string, list: Array<[string, string, CrewTask["state"]]>): CrewTask[] {
	return list.map(([title, assigneeId, state], index) => ({ id: `${jobId}-t${index}`, jobId, title, assigneeId, state, updatedAt: "2026-12-01T10:00:00.000Z" }));
}

/** Dark mode at work, as on the at-work board: the Builder holds the pen, QA is next, the Reviewer is called last. */
export const darkModeJob = (extraSeats: Record<string, SeatSpec> = {}, extra: Partial<CrewJob> = {}) => floorJob("dark-mode", "running", 1, {
	captain: "working", pm: "idle", designer: "done", builder: "working", qa: "idle", reviewer: { standby: true }, ...extraSeats,
}, {
	pen: "builder",
	tasks: floorTasks("dark-mode", [["Tokens", "designer", "done"], ["Switch", "builder", "in_progress"], ["Tests", "qa", "pending"], ["Review", "reviewer", "pending"]]),
	...extra,
});
