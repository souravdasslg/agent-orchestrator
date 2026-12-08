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
/** Ten members: the busy board's eight and two more (Edge-Full-House, Edge-Big-Crew). */
export const BIG_CREW: CrewMember[] = [...BUSY_CREW, crewMember("ops", "Ops"), crewMember("docs", "Docs")];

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

/** Export CSV, the edge boards' second job: its three members' desks take the whole second row. */
export const csvTasks = (states: Array<CrewTask["state"]>) => floorTasks("export-csv", [["Columns", "designer", states[0]], ["Export", "builder", states[1]], ["Tests", "qa", states[2]]]);
/** Waiting for your yes, the Captain at your desk and the rest at the room's table (Edge-Kickoff-Row2, before). */
export const exportCsvWaiting = floorJob("export-csv", "awaiting_approval", 2, { captain: "waiting", designer: "idle", builder: "idle", qa: "idle" });
/** Just kicked off, the Designer holding its pen (Edge-Kickoff-Row2, after). */
export const exportCsvKicked = floorJob("export-csv", "running", 2, { captain: "working", designer: "working", builder: "idle", qa: "idle" }, { pen: "designer", tasks: csvTasks(["in_progress", "pending", "pending"]) });
/** At work, QA testing with the pen (Edge-Two-Jobs). */
export const exportCsvRunning = floorJob("export-csv", "running", 2, { captain: "working", designer: "done", builder: "done", qa: "working" }, { pen: "qa", tasks: csvTasks(["done", "done", "in_progress"]) });
/** Shipped (Edge-Back). */
export const exportCsvShipped: CrewJob = { ...exportCsvRunning, phase: "done", pen: undefined };
/** Dark mode with all but the Reviewer done, the Reviewer still on the sofa (Edge-Back, after). */
export const darkModeBeforeCall = darkModeJob({ builder: "done", qa: "done" }, { pen: undefined });
/** Dark mode once the Captain has called the Reviewer (Edge-Called). */
export const darkModeCalled = darkModeJob({ designer: "done", builder: "done", qa: "done", reviewer: "working" }, {
	pen: undefined,
	tasks: floorTasks("dark-mode", [["Tokens", "designer", "done"], ["Switch", "builder", "done"], ["Tests", "qa", "done"], ["Review", "reviewer", "in_progress"]]),
});
