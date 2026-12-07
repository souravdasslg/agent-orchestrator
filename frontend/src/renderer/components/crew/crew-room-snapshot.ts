// Fork addition (Crew). A crew room as a conversation the real chat screen can
// draw: members' posts are assistant messages, the user's posts are the user's
// bubbles. The plan's steps become a numbered list; the approval and handoff
// lines are drawn under the message they follow (see CrewMessageSlot).
import type { ConversationItem, ConversationSnapshot } from "../../types/conversation";
import type { CrewJob, CrewMember, CrewRoomMessage } from "../../types/crew";
import { startingConversationSnapshot } from "../chat/OrchestratorStartingChat";

export function crewRoomId(jobId: string): string {
	return `crew:${jobId}`;
}

export function crewRoomSnapshot(job: CrewJob, messages: readonly CrewRoomMessage[], members: readonly CrewMember[]): ConversationSnapshot {
	const byId = new Map(members.map((member) => [member.id, member]));
	const items: ConversationItem[] = [];
	for (const message of messages) {
		if (message.kind === "approval") continue;
		if (message.author.kind === "user") {
			items.push({ kind: "message", id: message.id, sequence: message.sequence, revision: 0, role: "user", origin: "human", text: message.text, streaming: false, createdAt: message.createdAt });
			continue;
		}
		if (message.author.kind !== "member") continue;
		const member = byId.get(message.author.memberId);
		items.push({
			kind: "message",
			id: message.id,
			sequence: message.sequence,
			revision: 0,
			role: "assistant",
			origin: "provider",
			text: message.kind === "plan" && job.plan ? planText(job.plan.summary, job.plan.steps) : strongMentions(message.text, members),
			streaming: false,
			senderDisplayName: member?.name,
			senderLabel: member?.id,
			createdAt: message.createdAt,
		});
	}
	const base = startingConversationSnapshot(crewRoomId(job.id), "claude-code");
	return {
		...base,
		controller: { state: "ready" },
		items,
		latestSequence: job.latestSequence,
		oldestSequence: items[0]?.sequence ?? 0,
		title: job.title,
	};
}

/** "@Builder" reads as a name, not prose: members' @names are drawn in bold. */
function strongMentions(text: string, members: readonly CrewMember[]): string {
	if (members.length === 0) return text;
	const names = members.map((member) => member.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length);
	return text.replace(new RegExp(`@(${names.join("|")})(?![\\w-])`, "g"), "**@$1**");
}

function planText(summary: string, steps: readonly string[]): string {
	return [summary, "", ...steps.map((step, index) => `${index + 1}. ${step}`)].join("\n");
}
