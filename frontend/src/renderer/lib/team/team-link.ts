// Fork addition (Team). Which team program Builder HQ is connected to: only its
// address and name are kept, on this computer.
import { queryOptions } from "@tanstack/react-query";
import { create } from "zustand";
import { readCrewPref, writeCrewPref } from "../crew/crew-prefs";
import { plainText, readProgram, teamAddress, type TeamProgram } from "./team-events";

const LINK_KEY = "ao.team";
const ANSWER_MS = 5_000;
const LOOK_AGAIN_MS = 5_000;
const STILL_THERE_MS = 20_000;

export interface TeamLink {
	address: string;
	name: string;
	/** The program has a page for each project. */
	projectPages: boolean;
}

function readLink(): TeamLink | null {
	try {
		const saved = JSON.parse(readCrewPref(LINK_KEY) ?? "null") as Partial<TeamLink> | null;
		const address = typeof saved?.address === "string" ? teamAddress(saved.address) : undefined;
		return address ? { address, name: plainText(saved?.name), projectPages: saved?.projectPages === true } : null;
	} catch {
		return null;
	}
}

interface TeamLinkState {
	link: TeamLink | null;
	keep: (address: string, program: TeamProgram) => void;
	disconnect: () => void;
	/** How many teammates are at work, known only while the Team page is open. */
	working: number;
	setWorking: (working: number) => void;
}

export const useTeamLink = create<TeamLinkState>((set, get) => {
	const save = (link: TeamLink | null) => {
		writeCrewPref(LINK_KEY, JSON.stringify(link));
		set({ link });
	};
	return {
		link: readLink(),
		keep: (address, { name, projectSettings }) => {
			const old = get().link;
			const projectPages = projectSettings !== undefined;
			if (old?.address !== address || old.name !== name || old.projectPages !== projectPages) save({ address, name, projectPages });
		},
		disconnect: () => save(null),
		working: 0,
		setWorking: (working) => {
			if (get().working !== working) set({ working });
		},
	};
});

/** "silent": nothing answers there. "stranger": something does, but it is not a team program. */
export class NoTeamError extends Error {
	constructor(readonly why: "silent" | "stranger") {
		super(why);
	}
}

export async function findProgram(address: string, signal?: AbortSignal): Promise<TeamProgram> {
	const limit = AbortSignal.timeout(ANSWER_MS);
	let answer: unknown;
	try {
		const response = await fetch(`${address}/team.json`, { credentials: "omit", cache: "no-store", redirect: "error", signal: signal ? AbortSignal.any([signal, limit]) : limit });
		if (!response.ok) throw new NoTeamError("stranger");
		answer = await response.json();
	} catch (error) {
		if (error instanceof NoTeamError) throw error;
		throw new NoTeamError(error instanceof SyntaxError ? "stranger" : "silent");
	}
	const program = readProgram(address, answer);
	if (!program) throw new NoTeamError("stranger");
	return program;
}

/** While something shows the team, this notices the program closing, and coming back. */
export function teamProgramQuery(link: TeamLink | null) {
	return queryOptions<TeamProgram>({
		queryKey: ["team-program", link?.address],
		enabled: link !== null,
		retry: false,
		refetchInterval: ({ state }) => (state.status === "error" ? LOOK_AGAIN_MS : STILL_THERE_MS),
		queryFn: async ({ signal }) => {
			const { address } = link as TeamLink;
			const program = await findProgram(address, signal);
			if (useTeamLink.getState().link?.address === address) useTeamLink.getState().keep(address, program);
			return program;
		},
	});
}
