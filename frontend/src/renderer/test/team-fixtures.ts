// Fork addition (Team). Made-up steps of made-up people.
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
