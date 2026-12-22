// Fork addition (Crew). Parses daemon-formatted crew room and handoff relay
// envelopes inside a member's live session so they render cleanly with the
// sender's CrewFace instead of raw bracketed transport headers.

export interface ParsedCrewRelay {
	kind: "room" | "handoff";
	jobId: string;
	sequence: number;
	senderName: string;
	body: string;
	liveState?: string;
	branch?: string;
}

const LIVE_STATE_RE = /^\[Live crew state:\s*([^\]]+)\]\s*\n?/;
const ROOM_HEADER_RE = /^\[Crew room · job ([^\s·]+) · #(\d+) · from ([^\]]+)\]\s*\n?/;
const HANDOFF_HEADER_RE = /^\[Crew handoff · job ([^\s·]+) · #(\d+) · from ([^\]]+)\]\s*\n?/;
const ROOM_FOOTER_RE = /\n*Reply in the room with `ao crew say`\.?\s*$/;
const HANDOFF_BRANCH_RE = /^You now hold the pen on branch ([^\n.]+)\.?\s*\n?/;
const HANDOFF_FOOTER_RE = /\n*Commit your work on [^\n]+ and pass the pen with `ao crew handoff <next>` when done\.?\s*$/;

export function parseCrewRelayMessage(raw: string): ParsedCrewRelay | null {
	if (!raw) return null;
	let rest = raw.trim();
	let liveState: string | undefined;
	const stateMatch = LIVE_STATE_RE.exec(rest);
	if (stateMatch) {
		liveState = stateMatch[1]?.trim() || undefined;
		rest = rest.slice(stateMatch[0].length);
	}

	const roomMatch = ROOM_HEADER_RE.exec(rest);
	if (roomMatch) {
		const body = rest.slice(roomMatch[0].length).replace(ROOM_FOOTER_RE, "").trim();
		return {
			kind: "room",
			jobId: roomMatch[1]!,
			sequence: Number(roomMatch[2]),
			senderName: roomMatch[3]!.trim(),
			body,
			...(liveState ? { liveState } : {}),
		};
	}

	const handoffMatch = HANDOFF_HEADER_RE.exec(rest);
	if (handoffMatch) {
		let body = rest.slice(handoffMatch[0].length);
		let branch: string | undefined;
		const branchMatch = HANDOFF_BRANCH_RE.exec(body);
		if (branchMatch) {
			branch = branchMatch[1]?.trim() || undefined;
			body = body.slice(branchMatch[0].length);
		}
		body = body.replace(HANDOFF_FOOTER_RE, "").trim();
		return {
			kind: "handoff",
			jobId: handoffMatch[1]!,
			sequence: Number(handoffMatch[2]),
			senderName: handoffMatch[3]!.trim(),
			body,
			...(liveState ? { liveState } : {}),
			...(branch ? { branch } : {}),
		};
	}

	return null;
}

export function isCrewRelayText(raw: string): boolean {
	return parseCrewRelayMessage(raw) !== null;
}

export interface CancelledCrewRelayItem {
	id: string;
	text: string;
	createdAt: string;
}

type CollapsibleGroup = {
	key: string;
	turnId?: string;
	anchor: number;
	items: ReadonlyArray<{ kind: string; id: string; role?: string; text?: string; createdAt: string }>;
	outcome?: { state: string };
	cancelledCrewRelays?: CancelledCrewRelayItem[];
};

function singleCancelledCrewRelay(group: CollapsibleGroup): CancelledCrewRelayItem | null {
	if (group.outcome?.state !== "not_run" && group.outcome?.state !== "interrupted") return null;
	if (group.items.length !== 1) return null;
	const item = group.items[0]!;
	if (item.kind !== "message" || item.role !== "user" || !item.text || !isCrewRelayText(item.text)) return null;
	return { id: item.id, text: item.text, createdAt: item.createdAt };
}

/** Collapses runs of 2+ consecutive cancelled/not-run crew relay groups into one compact group. */
export function collapseCancelledCrewRelays<T extends CollapsibleGroup>(
	groups: T[],
): Array<T & { cancelledCrewRelays?: CancelledCrewRelayItem[] }> {
	const out: Array<T & { cancelledCrewRelays?: CancelledCrewRelayItem[] }> = [];
	let i = 0;
	while (i < groups.length) {
		const first = singleCancelledCrewRelay(groups[i]!);
		if (!first) {
			out.push(groups[i]!);
			i += 1;
			continue;
		}
		const run: CancelledCrewRelayItem[] = [first];
		let j = i + 1;
		while (j < groups.length) {
			const next = singleCancelledCrewRelay(groups[j]!);
			if (!next) break;
			run.push(next);
			j += 1;
		}
		if (run.length >= 2) {
			out.push({
				...groups[i]!,
				key: `cancelled-crew-relays:${groups[i]!.key}:${run.length}`,
				items: [],
				outcome: undefined,
				cancelledCrewRelays: run,
			});
		} else {
			out.push(groups[i]!);
		}
		i = j;
	}
	return out;
}
