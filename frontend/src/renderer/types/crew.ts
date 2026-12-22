// Fork addition (Crew). The shapes the Crew screens read. A project's members
// and agent files are the daemon's own API types; jobs and the room are the
// fake engine's in the browser preview until the daemon runs them.
import type { components } from "../../api/schema";

/** One agent on a project's crew: who it is, what it does and when to call it. A new member's id is empty until the daemon names it. */
export type CrewMember = components["schemas"]["ControllersCrewMember"];

/** The Captain leads every job; everyone else is a member it can call in. */
export type CrewRole = CrewMember["role"];

/** The whole crew works in one checkout per job, so only one writer edits at a time. */
export type CrewAccess = CrewMember["access"];

/** A helper defined in the project's .claude/agents, which Crew settings can bring in as a member. */
export type CrewAgentFile = components["schemas"]["ControllersCrewAgentFileView"];

/** Where a member stands in one job. Derived from its session, never stored. */
export type CrewSeatState = "idle" | "working" | "waiting" | "done" | "failed";

/** Structured wait reason from the daemon/fake; the UI words it through i18n. */
export interface CrewSeatWaiting {
	kind: "approval" | "input" | "pen" | "standby" | "start";
	afterMemberId?: string;
}

export interface CrewSeat {
	memberId: string;
	sessionId?: string;
	state: CrewSeatState;
	/** What the member is doing now, in a few words. */
	doing?: string;
	/** Structured wait reason, rendered by the UI via i18n. */
	waiting?: CrewSeatWaiting;
	/** Named in the plan but called in later; not on the job yet. */
	standby?: boolean;
	/** Parallel split branch when the approved plan gave this member its own worktree. */
	splitBranch?: string;
	/** Last observed activity timestamp from the backing live session (read-time derived). */
	lastActivityAt?: string;
	/** Effective harness for this seat (read-time derived). */
	harness?: string;
	/** Provider-reported model for this seat (separate from user config). */
	observedModel?: string;
	/** Provider-reported reasoning effort for this seat (separate from user config). */
	observedEffort?: string;
	/** Configured model choice (session/member/project). */
	configuredModel?: string;
	/** Configured reasoning effort choice (session/member/project). */
	configuredEffort?: string;
}

export interface CrewSplit {
	memberId: string;
	branch: string;
	merged: boolean;
}

export interface CrewPenQueueItem {
	memberId: string;
}

export interface CrewSessionSeat {
	projectId: string;
	jobId: string;
	memberId: string;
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

/** Where a job's title came from: naming in flight, first line, generated short name, or user rename. */
export type CrewJobTitleSource = "pending" | "input" | "named" | "user";

export interface CrewPlan {
	summary: string;
	steps: string[];
	pmBrief?: string;
	approvedAt?: string;
}

export interface CrewJob {
	id: string;
	projectId: string;
	title: string;
	titleSource?: CrewJobTitleSource;
	input: { text: string; links: CrewLink[] };
	phase: CrewJobPhase;
	plan?: CrewPlan;
	seats: CrewSeat[];
	tasks: CrewTask[];
	/** The job's one branch, in the one checkout the whole crew shares. */
	branch: string;
	/** The session owning the job's shared checkout (Captain). */
	ownerSessionId?: string;
	/** The writer editing now. A writer's turn waits while another holds it; a handoff passes it on. */
	pen?: string;
	/** Queued writer turns waiting for the shared-checkout pen. */
	penQueue?: CrewPenQueueItem[];
	/** The job's single pull request URL, once opened by the Captain. */
	prUrl?: string;
	prNumber?: number;
	splits?: CrewSplit[];
	agentMsgCount?: number;
	agentMsgBudget?: number;
	budgetBlocked?: string[];
	/** The sequence of the newest room message, so a reader can ask for what follows. */
	latestSequence: number;
	archivedAt?: string;
	pausedAt?: string;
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
	/** True when the daemon suppressed a duplicate/repeat post within 60s. */
	suppressed?: boolean;
}

/** A PM project record: decision (D-n), change (C-n), or feature (F-n). */
export type CrewRecord = components["schemas"]["ControllersCrewRecordView"];

/** One file or link pinned for every crew job on a project. */
export type CrewContextItem = components["schemas"]["ControllersCrewContextItemView"];

export type CrewContextItemInput = components["schemas"]["ControllersCrewContextItemInput"];

/** Per-project crew rules and pinned context. */
export type CrewProfile = components["schemas"]["ControllersCrewProfileResponse"];

/** One numbered (M-n) note the crew keeps between jobs. */
export type CrewMemoryNote = components["schemas"]["ControllersCrewMemoryNoteView"];

export type CrewCopyPart = "members" | "rules" | "context";

export type CrewCopyResult = components["schemas"]["ControllersCopyCrewResponse"];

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
