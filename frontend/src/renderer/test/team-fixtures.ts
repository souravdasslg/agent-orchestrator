// Fork addition (Team). A made-up team program and the steps of its made-up
// people, for the unit tests and the e2e specs.
import type { ActivityState, Doing, TeamActivity } from "../lib/team/team-events";

let count = 0;

export function teamStep({ at = Date.now(), person = "Sam", you = false, agent = "Claude", state = "started", doing = "reading" }: {
	at?: number;
	person?: string;
	you?: boolean;
	agent?: string;
	state?: ActivityState;
	doing?: Doing;
} = {}): TeamActivity {
	count += 1;
	return { id: `step-${count}`, at, person: { id: person.toLowerCase(), name: person, you }, agent: { id: agent, name: agent }, state, doing };
}

/** What the program answers at /team.json. */
export const TEAM_PROGRAM = { team: 1, name: "Night shift", events: "/team/events", settings: "/ui/settings", projectSettings: "/ui/project/{projectId}" };

/** What it says first on its stream. */
export const teamHello = () => ({ team: 1, name: TEAM_PROGRAM.name, sharing: false, listening: "on", since: new Date().toISOString() });

/** A step the way it is told on the stream. */
export const toldStep = (step: TeamActivity) => ({ v: 1, ...step, at: new Date(step.at).toISOString() });
