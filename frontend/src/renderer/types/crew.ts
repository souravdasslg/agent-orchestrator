// Fork addition (Crew). The shapes the Crew screens read. The daemon serves the
// crew's members and agent files (lib/crew/crew-daemon-client.ts maps them from
// its API); a fake engine in lib/crew serves everything in the browser preview.

/** The Captain leads every job; everyone else is a member it can call in. */
export type CrewRole = "captain" | "member";

/** The whole crew works in one checkout per job, so only one writer edits at a time. */
export type CrewAccess = "writes" | "reads";

/** One agent on a project's crew: who it is, what it does and when to call it. */
export interface CrewMember {
	id: string;
	projectId: string;
	name: string;
	role: CrewRole;
	/** "<colour>.<character>": the colour comes from the account palette, the character picks the face's hat. */
	look: string;
	/** One line: what this member does. Every member reads it to know whom to ask. */
	description: string;
	/** The member's own instructions, added to its session's prompt. */
	instructions: string;
	/** Hints that bring this member into a job, such as "figma.com" or "test". */
	callWhen: string[];
	/** Writers change files and run tests, one at a time (they hold the pen); readers read and talk at any time. */
	access: CrewAccess;
	/** One of the defaults every project starts with. */
	builtIn: boolean;
	position: number;
	/** The member's own agent and model; empty or absent runs it on the project's worker agent. */
	harness?: string;
	model?: string;
	/** The agent file the member came from, such as ".claude/agents/qa.md". */
	importedFrom?: string;
}

/** A helper defined in the project's .claude/agents, which Crew settings can bring in as a member. */
export interface CrewAgentFile {
	/** Relative to the project, such as ".claude/agents/qa.md". */
	path: string;
	name: string;
	description: string;
	instructions: string;
}

/** Where a member stands in one job. Derived from its session, never stored. */
export type CrewSeatState = "idle" | "working" | "waiting" | "done" | "failed";

export interface CrewSeat {
	memberId: string;
	sessionId?: string;
	state: CrewSeatState;
	/** What the member is doing now, in a few words. */
	doing?: string;
	/** Named in the plan but called in later; not on the job yet. */
	standby?: boolean;
}

export type CrewTaskState = "pending" | "in_progress" | "done";

export interface CrewTask {
	id: string;
	jobId: string;
	title: string;
	assigneeId?: string;
	state: CrewTaskState;
	updatedAt: string;
}

export interface CrewLink {
	url: string;
	kind: "figma" | "github" | "other";
}

/** A job moves forward only: the Captain plans, the user approves, the crew works. */
export type CrewJobPhase = "planning" | "awaiting_approval" | "running" | "done" | "cancelled";

export interface CrewPlan {
	summary: string;
	steps: string[];
	approvedAt?: string;
}

export interface CrewJob {
	id: string;
	projectId: string;
	title: string;
	input: { text: string; links: CrewLink[] };
	phase: CrewJobPhase;
	plan?: CrewPlan;
	seats: CrewSeat[];
	tasks: CrewTask[];
	/** The job's one branch, in the one checkout the whole crew shares. */
	branch: string;
	/** The writer editing now. A writer's turn waits while another holds it; a handoff passes it on. */
	pen?: string;
	/** The sequence of the newest room message, so a reader can ask for what follows. */
	latestSequence: number;
	createdAt: string;
	updatedAt: string;
}

export type CrewAuthor = { kind: "member"; memberId: string } | { kind: "user" } | { kind: "system" };

/** Plain posts, the Captain's plan, handoffs between members, task changes and the user's approval. */
export type CrewMessageKind = "post" | "plan" | "handoff" | "task" | "approval";

export interface CrewRoomMessage {
	id: string;
	jobId: string;
	/** Increases by one per message in a job; the room is read in this order. */
	sequence: number;
	createdAt: string;
	author: CrewAuthor;
	kind: CrewMessageKind;
	text: string;
	/** Member ids this message names. A mention wakes only those members. */
	mentions: string[];
	handoff?: { toId: string; taskId?: string };
}

/** What the sidebar line needs for one project, read for all projects in one call. */
export interface CrewProjectStatus {
	projectId: string;
	/** How many members are at work on the project's open jobs. */
	working: number;
	/** A job is waiting for the user's yes. */
	waitingForYou: boolean;
	openJobs: number;
	/** Who is on the open jobs, Captain first; those called in later are left out. */
	members: Array<{ memberId: string; look: string; name: string }>;
}
