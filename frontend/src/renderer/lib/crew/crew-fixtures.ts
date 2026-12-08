// Fork addition (Crew). The default crew every project starts with, and the
// scripted sample job the fake engine plays in the browser preview. Neutral
// sample content only: this fork is public.
import type { CrewAgentFile, CrewMember, CrewMessageKind, CrewSeatState, CrewTaskState } from "../../types/crew";

type DefaultMember = Omit<CrewMember, "projectId" | "position">;

/**
 * Copied into a project the first time its crew is read; the user can edit
 * them. The whole crew works in one checkout per job: writers take turns with
 * the pen, readers read and talk at any time.
 */
export const DEFAULT_CREW: readonly DefaultMember[] = [
	{
		id: "captain",
		name: "Captain",
		role: "captain",
		look: "violet.conductor",
		description: "Plans every job and asks for your yes",
		instructions: "Read the request and the roster. Post a short plan and wait for the user's yes. Then hand each part to one member, keep the task list true, and open one PR from the job branch when the work is done.",
		callWhen: [],
		access: "reads",
		builtIn: true,
	},
	{
		id: "designer",
		name: "Designer",
		role: "member",
		look: "pink.arranger",
		description: "Turns Figma frames and screenshots into specs",
		instructions: "Open every design link you are given. Put the design's tokens on the job branch and post sizes, colours, states and edge cases the Builder can follow. Check the built screen against the design before you finish.",
		callWhen: ["figma.com", "design", "screen"],
		access: "writes",
		builtIn: true,
	},
	{
		id: "builder",
		name: "Builder",
		role: "member",
		look: "orange.drummer",
		description: "Writes the code",
		instructions: "Build what the plan and the spec ask for, in the job's checkout, while you hold the pen. Commit small steps and say in the room what each commit does. Hand the pen on when your part is done.",
		callWhen: ["build", "fix", "add"],
		access: "writes",
		builtIn: true,
	},
	{
		id: "qa",
		name: "QA",
		role: "member",
		look: "teal.listener",
		description: "Tests the change and both edge cases",
		instructions: "Read the Builder's commits as they land. When you hold the pen, write the tests the change needs and run them. Report what fails to the member who owns it.",
		callWhen: ["test", "regression"],
		access: "writes",
		builtIn: true,
	},
	{
		id: "reviewer",
		name: "Reviewer",
		role: "member",
		look: "green.tuner",
		description: "Reads the whole branch before the PR",
		instructions: "Review the job branch against the plan and the project's rules. Post findings with the file and line. You read and run read-only commands only.",
		callWhen: ["review"],
		access: "reads",
		builtIn: true,
	},
];

/** Members a plan adds when the request names no one: the writers who build and test. */
export const PLAN_ADDS: readonly string[] = ["builder", "qa"];

/** The sample request the preview opens with. */
export const SAMPLE_JOB_TEXT = "Dark mode for the editor. Design: https://www.figma.com/design/EXAMPLE/editor?node-id=4-21";

export const SAMPLE_PLAN = {
	summary: "Here's the plan:",
	steps: [
		"Designer reads the Figma frame and posts the dark palette.",
		"Builder adds a Dark theme setting and the editor colours.",
		"QA checks contrast and both themes.",
		"Reviewer reads the branch before the PR.",
	],
};

/** What a member is doing after a beat. */
export type SeatChange = { state: CrewSeatState; doing?: string };

/** One beat of the scripted job, played after the user approves the plan. */
export interface CrewScriptBeat {
	from: string;
	kind: CrewMessageKind;
	text: string;
	mentions?: string[];
	/** Passes the pen (and the turn) to this member. */
	handoffTo?: string;
	/** What each named member is doing after this beat; others keep their state. */
	seats?: Record<string, SeatChange>;
	/** Task changes after this beat, by task key. */
	tasks?: Record<string, CrewTaskState>;
}

export const SAMPLE_TASKS = [
	{ key: "palette", title: "Dark palette from Figma", assignee: "designer" },
	{ key: "theme", title: "Theme setting and editor colours", assignee: "builder" },
	{ key: "tests", title: "Contrast and theme tests", assignee: "qa" },
	{ key: "review", title: "Review before the PR", assignee: "reviewer" },
] as const;

/** The first writer to get the pen once the plan is approved. */
export const SAMPLE_FIRST_WRITER = "designer";

/** What the preview offers to import from .claude/agents; Phase 2 reads the real folder. */
export const SAMPLE_AGENT_FILES: CrewAgentFile[] = [
	{ path: ".claude/agents/accessibility.md", name: "Accessibility", description: "Checks contrast, labels and focus order", instructions: "Check every changed screen for contrast, labels and keyboard focus. Report what fails, with the fix." },
	{ path: ".claude/agents/api-designer.md", name: "API designer", description: "Shapes endpoints and their errors before code", instructions: "Propose the endpoint, its request and response, and every error it returns, before anyone writes it." },
	{ path: ".claude/agents/release-notes.md", name: "Release notes", description: "Writes release notes from merged work", instructions: "Write short release notes in plain words: what changed for the user, nothing internal." },
];

/** Beats played to reach the "working" board on the design canvas. */
export const SAMPLE_RUNNING_BEATS = 6;

export const SAMPLE_SCRIPT: readonly CrewScriptBeat[] = [
	{
		from: "designer", kind: "post", text: "Opening frame 4:21 in Figma.",
		seats: { captain: { state: "working", doing: "Watching the room" }, designer: { state: "working", doing: "Reading the Figma frame" } },
		tasks: { palette: "in_progress" },
	},
	{
		from: "designer", kind: "handoff", text: "Opened frame 4:21. The dark palette is on the branch: editor background, text, selection and gutter.",
		handoffTo: "builder",
		seats: { designer: { state: "done", doing: "Palette posted" }, builder: { state: "working", doing: "Adding the theme switch" } },
		tasks: { palette: "done", theme: "in_progress" },
	},
	{
		from: "builder", kind: "post", text: "Dark theme added under View, Theme. Commit `3f2a91c` on `crew/dark-mode`.",
		seats: { qa: { state: "working", doing: "Testing both themes" } },
	},
	{
		from: "qa", kind: "post", text: "@Builder does the editor follow the system theme on first launch?",
		mentions: ["builder"],
	},
	{
		from: "builder", kind: "post", text: "Yes, it starts on System. I added a test for it.",
	},
	{
		from: "qa", kind: "post", text: "I'll test both themes when Builder hands over.",
	},
	{
		from: "builder", kind: "handoff", text: "Theme switch is done. Over to you, QA.",
		handoffTo: "qa",
		seats: { builder: { state: "done", doing: "Theme switch done" } },
		tasks: { theme: "done", tests: "in_progress" },
	},
	{
		from: "qa", kind: "post", text: "Contrast passes on both themes. Five tests added, all green.",
		seats: { qa: { state: "done", doing: "Tests pass" }, reviewer: { state: "working", doing: "Reading the job branch" } },
		tasks: { tests: "done", review: "in_progress" },
	},
	{
		from: "reviewer", kind: "post", text: "Looks good. One nit: call the setting theme, not mode, so it matches the menu.",
		mentions: ["builder"],
		seats: { builder: { state: "working", doing: "Renaming the setting" } },
	},
	{
		from: "builder", kind: "post", text: "Renamed. Commit `0d7e2aa`.",
		seats: { builder: { state: "done", doing: "Theme switch done" }, reviewer: { state: "done", doing: "Approved" } },
		tasks: { review: "done" },
	},
	{
		from: "captain", kind: "post", text: "Opened PR #128 from `crew/dark-mode`. Done here.",
		seats: { captain: { state: "done", doing: "PR opened" } },
	},
];
