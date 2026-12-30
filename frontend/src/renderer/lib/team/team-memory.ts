// Fork addition (Team). What we remember of the team while its page is open:
// the last hour, and the last thing each agent did. Nothing is saved.
import { CREW_COLORS, CREW_HATS, CREW_SKINS, crewLookToken, parseCrewLook } from "../crew/crew-looks";
import type { TeamActivity } from "./team-events";

const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
const LIMITS = { recent: 2_000, people: 200, agents: 20 };

/** Seen within this, someone is at work. */
const WORKING = 2 * MINUTE;
/** One long step keeps its agent at work this long, and a question keeps it waiting. */
const OPEN_STEP = 30 * MINUTE;
const PAUSED = 15 * MINUTE;

export type Presence = "working" | "waiting" | "paused" | "quiet";
const BUSIEST_FIRST: readonly Presence[] = ["working", "waiting", "paused", "quiet"];

interface AgentRecord {
	last: TeamActivity;
	/** It tells us when a step ends, so a step without an end is still going. */
	finishes: boolean;
}

interface PersonRecord {
	id: string;
	name: string;
	you: boolean;
	look: string;
	agents: ReadonlyMap<string, AgentRecord>;
}

export interface TeamMemory {
	/** In the order they were first seen, which is the order they get desks in. */
	people: ReadonlyMap<string, PersonRecord>;
	/** The last hour, oldest first. */
	recent: readonly TeamActivity[];
}

export const NOBODY: TeamMemory = { people: new Map(), recent: [] };

export interface TeamAgent {
	id: string;
	name: string;
	presence: Presence;
	last: TeamActivity;
}

export interface Teammate {
	id: string;
	name: string;
	you: boolean;
	look: string;
	presence: Presence;
	/** The step that says how they are doing. */
	last: TeamActivity;
	/** Busiest first, then newest. */
	agents: readonly TeamAgent[];
}

/** Always yours, so nobody else gets its colour while there are others left. */
export const YOUR_LOOK = "gold.conductor";

/** The same person gets the same look every time, unless someone here already has that colour. */
export function lookFor(id: string, taken: ReadonlySet<string>): string {
	let hash = 7;
	for (const char of id) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
	const colors = CREW_COLORS.map((_, index) => CREW_COLORS[(hash + index) % CREW_COLORS.length]);
	const used = new Set([...taken].map((look) => parseCrewLook(look).color));
	const color = colors.find((each) => !used.has(each)) ?? colors[0];
	return crewLookToken({ color, character: "conductor", hat: CREW_HATS[(hash >>> 4) % CREW_HATS.length], skin: CREW_SKINS[(hash >>> 8) % CREW_SKINS.length] });
}

function keepNewest<Value>(map: Map<string, Value>, limit: number, ageOf: (value: Value) => number): void {
	while (map.size > limit) {
		const [oldest] = [...map].reduce((a, b) => (ageOf(b[1]) < ageOf(a[1]) ? b : a));
		map.delete(oldest);
	}
}

const lastSeen = ({ agents }: PersonRecord) => Math.max(...[...agents.values()].map(({ last }) => last.at));

/** Adds steps in the order they came. */
export function hear(memory: TeamMemory, activities: readonly TeamActivity[], now: number): TeamMemory {
	if (activities.length === 0) return memory;
	const people = new Map(memory.people);
	const looks = new Set([YOUR_LOOK, ...[...people.values()].map(({ look }) => look)]);
	const heard = new Set(memory.recent.map(({ id }) => id));
	const recent = memory.recent.filter(({ at }) => now - at < HOUR);
	for (const activity of activities) {
		if (heard.has(activity.id)) continue;
		heard.add(activity.id);
		const { person, agent } = activity;
		const known = people.get(person.id);
		const look = person.you ? YOUR_LOOK : (known?.look ?? lookFor(person.id, looks));
		looks.add(look);
		const agents = new Map(known?.agents);
		agents.set(agent.id, { last: activity, finishes: activity.state === "finished" || (agents.get(agent.id)?.finishes ?? false) });
		keepNewest(agents, LIMITS.agents, ({ last }) => last.at);
		people.set(person.id, { ...person, look, agents });
		if (now - activity.at < HOUR) recent.push(activity);
	}
	keepNewest(people, LIMITS.people, lastSeen);
	return { people, recent: recent.slice(-LIMITS.recent) };
}

/** Starts again from what the program remembers. Whoever we already know keeps their desk and look. */
export function hearAgain(memory: TeamMemory, activities: readonly TeamActivity[], now: number): TeamMemory {
	const fresh = hear({ ...NOBODY, people: new Map([...memory.people].map(([id, person]) => [id, { ...person, agents: new Map() }])) }, activities, now);
	return { ...fresh, people: new Map([...fresh.people].filter(([, { agents }]) => agents.size > 0)) };
}

function presenceOf({ last, finishes }: AgentRecord, now: number): Presence {
	const age = now - last.at;
	if (last.state === "waiting" && age < OPEN_STEP) return "waiting";
	if (age < WORKING || (last.state === "started" && finishes && age < OPEN_STEP)) return "working";
	return age < PAUSED ? "paused" : "quiet";
}

export function teammates({ people }: TeamMemory, now: number): Teammate[] {
	return [...people.values()].map(({ agents: records, ...person }) => {
		const agents = [...records]
			.map(([id, record]): TeamAgent => ({ id, name: record.last.agent.name, presence: presenceOf(record, now), last: record.last }))
			.sort((a, b) => BUSIEST_FIRST.indexOf(a.presence) - BUSIEST_FIRST.indexOf(b.presence) || b.last.at - a.last.at);
		return { ...person, presence: agents[0].presence, last: agents[0].last, agents };
	});
}

/** A step is told when it starts and again when it ends. This keeps one of the two, so each is there once. */
export function stepsIn(recent: readonly TeamActivity[]): TeamActivity[] {
	const open = new Map<string, number>();
	return recent.filter(({ agent, person, doing, state }) => {
		const key = JSON.stringify([person.id, agent.id, doing]);
		const started = open.get(key) ?? 0;
		if (state === "started") open.set(key, started + 1);
		if (state !== "finished" || started === 0) return true;
		open.set(key, started - 1);
		return false;
	});
}

/** How many steps someone took in each slice of the last hour, oldest slice first. */
export function lastHour(steps: readonly TeamActivity[], now: number, slices: number): ReadonlyMap<string, number[]> {
	const bars = new Map<string, number[]>();
	for (const { person, at } of steps) {
		const slice = slices - 1 - Math.floor((Math.max(0, now - at) / HOUR) * slices);
		if (slice < 0) continue;
		let counts = bars.get(person.id);
		if (!counts) {
			counts = new Array<number>(slices).fill(0);
			bars.set(person.id, counts);
		}
		counts[slice] += 1;
	}
	return bars;
}
