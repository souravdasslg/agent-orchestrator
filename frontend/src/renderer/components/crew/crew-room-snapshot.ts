// Fork addition (Crew). A crew room as a conversation the real chat screen can
// draw: members' posts are assistant messages, the user's posts are the user's
// bubbles, each drawn from its message alone. The approval and handoff lines
// are drawn under the message they follow (see CrewMessageSlot).
import { mentionText, splitByMentions } from "../../lib/cloud-mentions";
import type { ConversationItem, ConversationSnapshot } from "../../types/conversation";
import type { CrewMember, CrewRoomMessage } from "../../types/crew";
import { startingConversationSnapshot } from "../chat/OrchestratorStartingChat";

export function crewRoomId(jobId: string): string {
	return `crew:${jobId}`;
}

export function crewRoomSnapshot(jobId: string, title: string, messages: readonly CrewRoomMessage[], members: readonly CrewMember[]): ConversationSnapshot {
	const byId = new Map(members.map((member) => [member.id, member]));
	const items: ConversationItem[] = [];
	for (const message of messages) {
		if (message.kind === "approval") continue;
		const base = { kind: "message", id: message.id, sequence: message.sequence, revision: 0, streaming: false, createdAt: message.createdAt } as const;
		if (message.author.kind === "user") {
			items.push({ ...base, role: "user", origin: "human", text: message.text });
			continue;
		}
		if (message.author.kind === "system") {
			items.push({ ...base, role: "assistant", origin: "daemon", text: strongMentions(message, byId), senderDisplayName: "Crew", senderLabel: "system" });
			continue;
		}
		const member = byId.get(message.author.memberId);
		items.push({ ...base, role: "assistant", origin: "provider", text: strongMentions(message, byId), senderDisplayName: member?.name, senderLabel: member?.id });
	}
	return {
		...startingConversationSnapshot(crewRoomId(jobId), "claude-code"),
		controller: { state: "ready" },
		items,
		latestSequence: messages.at(-1)?.sequence ?? 0,
		oldestSequence: items[0]?.sequence ?? 0,
		title,
	};
}

/** "@Builder" reads as a name, not prose: the members a message names are drawn in bold, matched as the composer matches its chips. */
function strongMentions(message: CrewRoomMessage, byId: ReadonlyMap<string, CrewMember>): string {
	const named = message.mentions.flatMap((id) => byId.get(id) ?? []);
	if (named.length === 0) return message.text;
	return splitByMentions(message.text, named).map((part) => (typeof part === "string" ? part : `**${mentionText(part)}**`)).join("");
}
