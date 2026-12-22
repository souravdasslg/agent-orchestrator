// Fork addition (Crew). Supplies active crew job context to an embedded
// SessionView / SessionChatSurface without changing non-crew sessions.
import { createContext, useContext, type ReactNode } from "react";
import type { ComposerMention } from "../../lib/cloud-mentions";
import type { CrewJob, CrewMember, CrewRoomMessage } from "../../types/crew";
import type { ComposerMentionSource } from "../chat/ChatComposer";

export interface CrewLiveContextValue {
	job: CrewJob;
	members: readonly CrewMember[];
	roomMessages: readonly CrewRoomMessage[];
	activeMemberId?: string;
	onSelectMember: (memberId: string) => void;
	/** Crew-level docks and status banners placed above the live session composer. */
	crewDock?: ReactNode;
	/** Crew `@mention` autocomplete source for the live session composer. */
	crewMentions?: ComposerMentionSource;
	/** Handles `@mention` room sends and non-pen shared-writer sends; returns true if handled. */
	onCrewSend?: (text: string, mentions?: ComposerMention[]) => Promise<boolean>;
	/** Opens the Files inspector in the enclosing CrewRoom when triggered from the live chat. */
	onOpenFiles?: () => void;
	/** Opens a specific changed file in the enclosing CrewRoom inspector. */
	onOpenFile?: (path: string, line?: number) => void;
	/** True when SessionView is hosted inside CrewRoom's unified frame. */
	embeddedInCrewRoom?: boolean;
}

export const CrewLiveContext = createContext<CrewLiveContextValue | null>(null);

export function useCrewLiveContext(): CrewLiveContextValue | null {
	return useContext(CrewLiveContext);
}
