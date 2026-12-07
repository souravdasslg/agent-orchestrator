// Fork addition (Crew). Upstream's AssistantMessage reads this slot, so a crew
// room drawn on the real chat screen can put the member's face and name above
// a message and a handoff or approval line under it. Outside a crew room the
// slot is empty and the chat is unchanged.
import { createContext, type ReactNode } from "react";

export interface CrewMessageDecoration {
	header?: ReactNode;
	footer?: ReactNode;
}

/** Given a message id, what to draw above and below it; undefined draws nothing. */
export type CrewMessageDecorator = (messageId: string) => CrewMessageDecoration | undefined;

export const CrewMessageSlot = createContext<CrewMessageDecorator | null>(null);
