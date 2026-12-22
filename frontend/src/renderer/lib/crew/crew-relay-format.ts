// Fork addition (Crew). Reads the room messages, handoffs and notices the daemon sends into a member's session.
import type { TFunction } from "i18next";

export interface CrewRelay {
	kind: "room" | "handoff";
	sequence: number;
	senderName: string;
	body: string;
	liveState?: string;
}

export type CrewRelayPart = CrewRelay | { kind: "notice"; count: number; first: number; last: number } | { kind: "text"; body: string };

const LIVE_STATE_RE = /^\[Live crew state:\s*([^\]]+)\]\s*\n?/;
const HEADER_RE = /^\[Crew (room|handoff) · job [^\s·]+ · #(\d+) · from ([^\n]+)\][^\S\n]*(?:\n|$)/;
const ROOM_FOOTER_RE = /\n*Reply in the room with `ao crew say`\.?\s*$/;
const HANDOFF_BRANCH_RE = /^You now hold the pen on branch [^\n]+\n?/;
const HANDOFF_FOOTER_RE = /\n*Commit your work on [^\n]+ and pass the pen with `ao crew handoff <next>` when done\.?\s*$/;
const NOTICE_RE = /^(\d+) new room messages? \(#(\d+)(?:–#(\d+))?\)\. Run `ao crew room --after \d+` to read (?:it|them)\.$/;
const RELAY_HINT_RE = /\[Crew (?:room|handoff) · job |Run `ao crew room --after /;
// The daemon joins queued messages with this rule; one inside a message's own text is not a join.
const JOIN_RE =
	/(?<=\nReply in the room with `ao crew say`\.|\nCommit your work on [^\n]+ and pass the pen with `ao crew handoff <next>` when done\.|Run `ao crew room --after \d+` to read (?:it|them)\.)\n\n---\n\n|\n\n---\n\n(?=\[Live crew state: |\[Crew (?:room|handoff) · job |\d+ new room messages? \(#)/;
const SENDER_PREFIX_RE = /^\[(?:from|via) [^\]\n]+\]\s*/;
const REPORTS_OPEN = "\n\n<ao-worker-reports>\n";

function parsePiece(text: string): CrewRelayPart {
	const notice = NOTICE_RE.exec(text);
	if (notice) return { kind: "notice", count: Number(notice[1]), first: Number(notice[2]), last: Number(notice[3] ?? notice[2]) };
	const state = LIVE_STATE_RE.exec(text);
	const rest = state ? text.slice(state[0].length) : text;
	const header = HEADER_RE.exec(rest);
	if (!header) return { kind: "text", body: text };
	const kind = header[1] as CrewRelay["kind"];
	const content = rest.slice(header[0].length);
	const body = kind === "room" ? content.replace(ROOM_FOOTER_RE, "") : content.replace(HANDOFF_BRANCH_RE, "").replace(HANDOFF_FOOTER_RE, "");
	const liveState = state?.[1]?.trim();
	return { kind, sequence: Number(header[2]), senderName: header[3]!.trim(), body: body.trim(), ...(liveState ? { liveState } : {}) };
}

/** Every message the daemon joined into one turn, in order; null when none of them came from the crew. */
export function parseCrewRelays(raw: string): CrewRelayPart[] | null {
	if (!RELAY_HINT_RE.test(raw)) return null;
	const parts = raw.split(JOIN_RE).map((piece) => piece.trim()).filter(Boolean).map(parsePiece);
	return parts.some((part) => part.kind !== "text") ? parts : null;
}

type RelayItem = {
	kind: string;
	origin?: string;
	clientMessageId?: string;
	text?: string;
	summary?: string;
	detail?: { text?: string; origin?: string };
};

const relaysByItem = new WeakMap<RelayItem, CrewRelayPart[] | null>();

/** What the daemon sent, not a person: every relay is, but one that opens a called-in member's chat is stored as the user's. */
function sentByDaemon(item: RelayItem, inCrewChat: boolean): boolean {
	const origin = item.kind === "message" ? item.origin : item.detail?.origin;
	return origin !== "human" || (inCrewChat && item.kind === "message" && !item.clientMessageId);
}

/** The crew messages in one timeline item. Items never change in place, so each is read once. */
export function crewRelaysOf(item: RelayItem, inCrewChat = false): CrewRelayPart[] | null {
	if (!sentByDaemon(item, inCrewChat)) return null;
	let parts = relaysByItem.get(item);
	if (parts === undefined) {
		const text = (item.kind === "message" ? item.text : (item.detail?.text ?? item.summary)) ?? "";
		parts = parseCrewRelays(text.split(REPORTS_OPEN)[0]!.replace(SENDER_PREFIX_RE, ""));
		relaysByItem.set(item, parts);
	}
	return parts;
}

/** What the senders wrote, or what they did, for a one-line row; undefined for any other message. */
export function crewRelayText(item: RelayItem, t: TFunction): string | undefined {
	return crewRelaysOf(item)
		?.map((part) => {
			if (part.kind === "notice") return t("crew.relay.newMessages", { count: part.count });
			return part.body || (part.kind === "handoff" ? t("crew.relay.handoffFrom", { name: part.senderName }) : "");
		})
		.filter(Boolean)
		.join("\n");
}

type CollapsibleGroup = {
	key: string;
	items: ReadonlyArray<RelayItem & { role?: string }>;
	outcome?: { state: string };
	cancelledCrewRelays?: true;
};

function isCancelledRelay(group: CollapsibleGroup): boolean {
	if (group.outcome?.state !== "not_run" && group.outcome?.state !== "interrupted") return false;
	const item = group.items[0];
	if (group.items.length !== 1 || item?.kind !== "message" || item.role !== "user" || item.text?.includes(REPORTS_OPEN)) return false;
	return crewRelaysOf(item)?.every((part) => part.kind !== "text") ?? false;
}

/** Collapses each run of two or more crew messages that never ran into one group. `runKeys` keeps a run's key while older history joins it. */
export function collapseCancelledCrewRelays<T extends CollapsibleGroup>(groups: T[], runKeys: Map<string, string> = new Map()): T[] {
	const out: T[] = [];
	const used = new Set<string>();
	for (let i = 0; i < groups.length; ) {
		let end = i;
		while (end < groups.length && isCancelledRelay(groups[end]!)) end += 1;
		const group = groups[i]!;
		if (end - i < 2) {
			out.push(group);
			i += 1;
			continue;
		}
		const run = groups.slice(i, end);
		const key = run.map((entry) => runKeys.get(entry.key)).find((held) => held && !used.has(held)) ?? `cancelled-crew-relays:${group.key}`;
		used.add(key);
		for (const entry of run) runKeys.set(entry.key, key);
		out.push({
			...group,
			key,
			items: run.flatMap((entry) => entry.items),
			outcome: undefined,
			cancelledCrewRelays: true,
		});
		i = end;
	}
	return out;
}
