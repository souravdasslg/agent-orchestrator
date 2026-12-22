// Fork addition (Crew). A member's agent icon with its model and effort label.
import { AgentAvatar, type AgentAvatarProps } from "../AgentAvatar";

export function CrewModelLabel({ harness, label }: { harness?: string; label: string }) {
	return (
		<>
			{harness ? <AgentAvatar provider={harness as AgentAvatarProps["provider"]} className="size-icon-xs shrink-0" decorative /> : null}
			<span className="truncate">{label}</span>
		</>
	);
}
