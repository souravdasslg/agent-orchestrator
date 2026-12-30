// Fork addition (Team). Where the team stands in the Studio's room. At their
// own desk they are working or taking a short break, in the meeting room they
// are planning, and on the sofa they have not been heard from for a while.
import type { CrewMark } from "../crew/crew-next-step";
import type { OwnedDesk, RoomModel, RoomPerson, RoomTask } from "../studio/room-model";
import { desksFor, isSeated, LOUNGE, MEETING_SEATS, type RoomSpot } from "../studio/room-plan";
import type { Presence, Teammate } from "./team-memory";

/** Your own place in the room. Names never start with a space here, so nobody else's id can be this. */
export const YOU = " you";

/** The Studio's glyphs: a teammate's question is for their own person, so it never gets the amber one. */
export const PRESENCE_MARK: Record<Presence, CrewMark> = { working: "working", waiting: "next", paused: "idle", quiet: "off" };

const COLUMN = { waiting: "todo", working: "doing", paused: "done" } as const satisfies Record<Exclude<Presence, "quiet">, RoomTask["column"]>;

const HANDS_ON = new Set(["writing", "running"]);

/** Desks go out in order of arrival. Whoever comes after they run out borrows one from someone who is quiet. */
function assignDesks(team: readonly Teammate[]): OwnedDesk[] {
	const desks = desksFor(team.length + 1);
	const owners: Array<string | undefined> = [YOU, ...team.slice(0, desks.length - 1).map(({ id }) => id)];
	const needsDesk = new Set(team.filter(({ presence }) => presence !== "quiet").map(({ id }) => id));
	for (const { id } of team.slice(desks.length - 1)) {
		if (!needsDesk.has(id)) continue;
		const free = owners.findIndex((owner, index) => index > 0 && !(owner && needsDesk.has(owner)));
		if (free < 0) break;
		owners[free] = id;
	}
	return desks.map((desk, index) => ({ desk, ownerId: owners[index] }));
}

/** `you` is there once your own steps come back from the team. */
export function buildTeamRoom(others: readonly Teammate[], you: Teammate | undefined, titleOf: (mate: Teammate) => string): RoomModel {
	const desks = assignDesks(others);
	const taken = new Set<string>();
	const take = (from: readonly RoomSpot[]) => {
		const spot = from.find(({ id }) => !taken.has(id));
		if (spot) taken.add(spot.id);
		return spot;
	};
	const place = (mate: Teammate, id: string): RoomPerson => {
		const person = { memberId: id, mark: PRESENCE_MARK[mate.presence], holdsPen: false };
		if (mate.presence === "working" && mate.last.doing === "planning") {
			const seat = take(MEETING_SEATS);
			if (seat) return { ...person, spot: seat, pose: "sit" };
		}
		const spot = desks.find(({ ownerId }) => ownerId === id)?.desk.spot ?? take(LOUNGE);
		if (spot && !isSeated(spot)) return { ...person, spot, pose: "stand" };
		if (mate.presence === "waiting") return { ...person, spot, pose: "ask" };
		if (mate.presence === "paused") return { ...person, spot, pose: "sit" };
		return { ...person, spot, pose: HANDS_ON.has(mate.last.doing) ? "type" : "read" };
	};
	const here = new Map<string, RoomPerson>();
	here.set(YOU, you && you.presence !== "quiet" ? place(you, YOU) : { memberId: YOU, mark: "idle", holdsPen: false, spot: desks[0].desk.spot, pose: "sit" });
	for (const mate of others) if (mate.presence !== "quiet") here.set(mate.id, place(mate, mate.id));
	// The sofa fills last, so nobody at work is left without a place by someone who is quiet.
	for (const { id, presence } of others) {
		if (presence !== "quiet") continue;
		const spot = take(LOUNGE);
		here.set(id, { memberId: id, mark: PRESENCE_MARK.quiet, holdsPen: false, spot, pose: spot && !isSeated(spot) ? "stand" : "rest" });
	}
	const tasks = others.flatMap((mate): RoomTask[] => (mate.presence === "quiet" ? [] : [{ id: mate.id, title: titleOf(mate), column: COLUMN[mate.presence], ownerId: mate.id }]));
	return { people: [YOU, ...others.map(({ id }) => id)].flatMap((id) => here.get(id) ?? []), desks, tasks };
}
