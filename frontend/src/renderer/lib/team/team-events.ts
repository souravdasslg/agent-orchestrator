// Fork addition (Team). What a team's own program on this computer may tell
// Builder HQ. Everything here was written by someone else, so it is read field
// by field, cut to size, and anything unknown is left out.

export const DOINGS = ["reading", "searching", "browsing", "writing", "running", "planning", "helping", "other"] as const;
export type Doing = (typeof DOINGS)[number];

const STATES = ["started", "finished", "waiting"] as const;
export type ActivityState = (typeof STATES)[number];

const LISTENING = ["off", "noKey", "connecting", "on", "refused"] as const;
export type Listening = (typeof LISTENING)[number];

const MAX_ID = 100;
const MAX_NAME = 60;

/** One step of someone's agent. It never holds a command, a file or a tool's name. */
export interface TeamActivity {
	id: string;
	at: number;
	person: { id: string; name: string; you: boolean };
	agent: { id: string; name: string };
	state: ActivityState;
	doing: Doing;
}

export interface TeamHello {
	name: string;
	sharing: boolean;
	listening: Listening;
	/** When it began listening to the team. */
	since?: number;
}

/** A team program, with its addresses spelled out. */
export interface TeamProgram {
	name: string;
	events: string;
	settings?: string;
	/** Holds {projectId}. */
	projectSettings?: string;
}

type Fields = Record<string, unknown>;

const fieldsOf = (value: unknown): Fields | undefined => (typeof value === "object" && value !== null ? (value as Fields) : undefined);

/** Text without control characters or the ones that turn its direction around. */
export function plainText(value: unknown, limit = MAX_NAME): string {
	if (typeof value !== "string") return "";
	const cleaned = value.slice(0, limit * 4).replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();
	return [...cleaned].slice(0, limit).join("").trim();
}

const oneOf = <Value extends string>(values: readonly Value[], value: unknown): Value | undefined => values.find((each) => each === value);

function timeOf(value: unknown): number | undefined {
	const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
	return Number.isNaN(time) ? undefined : time;
}

export function readActivity(value: unknown): TeamActivity | undefined {
	const raw = fieldsOf(value);
	const person = fieldsOf(raw?.person);
	const agent = fieldsOf(raw?.agent);
	const id = plainText(raw?.id, MAX_ID);
	const personId = plainText(person?.id, MAX_ID);
	const name = plainText(person?.name);
	const agentId = plainText(agent?.id, MAX_ID);
	const at = timeOf(raw?.at);
	const state = oneOf(STATES, raw?.state);
	if (!id || !personId || !name || !agentId || at === undefined || !state) return undefined;
	return {
		id,
		at,
		person: { id: personId, name, you: person?.you === true },
		agent: { id: agentId, name: plainText(agent?.name) },
		state,
		doing: oneOf(DOINGS, raw?.doing) ?? "other",
	};
}

export function readHello(value: unknown): TeamHello | undefined {
	const raw = fieldsOf(value);
	if (raw?.team !== 1) return undefined;
	return { name: plainText(raw.name), sharing: raw.sharing === true, listening: oneOf(LISTENING, raw.listening) ?? "off", since: timeOf(raw.since) };
}

/**
 * The address of a team program: 127.0.0.1 and nothing else, so no other
 * computer is ever read or shown. "47800" and "localhost:47800" work too.
 */
export function teamAddress(typed: string): string | undefined {
	const text = typed.trim();
	const spelled = /^\d+$/.test(text) ? `127.0.0.1:${text}` : text;
	let url: URL;
	try {
		url = new URL(/^[a-z]+:\/\//i.test(spelled) ? spelled : `http://${spelled}`);
	} catch {
		return undefined;
	}
	if (url.hostname === "localhost") url.hostname = "127.0.0.1";
	if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || url.username || url.password) return undefined;
	return url.origin;
}

/** A page or stream of the program, or undefined when it is somewhere else. */
function ownUrl(address: string, path: unknown): string | undefined {
	if (typeof path !== "string" || !path.startsWith("/")) return undefined;
	try {
		const url = new URL(path, address);
		return url.origin === address ? url.href : undefined;
	} catch {
		return undefined;
	}
}

export function readProgram(address: string, value: unknown): TeamProgram | undefined {
	const raw = fieldsOf(value);
	const name = plainText(raw?.name);
	const events = ownUrl(address, raw?.events);
	if (raw?.team !== 1 || !name || !events) return undefined;
	return { name, events, settings: ownUrl(address, raw.settings), projectSettings: projectPage(address, raw.projectSettings) };
}

const PROJECT_ID = "{projectId}";

function projectPage(address: string, path: unknown): string | undefined {
	if (typeof path !== "string" || !path.includes(PROJECT_ID) || !ownUrl(address, path)) return undefined;
	return `${address}${path}`;
}

export function projectPageUrl(template: string, projectId: string): string {
	return template.replaceAll(PROJECT_ID, () => encodeURIComponent(projectId));
}
