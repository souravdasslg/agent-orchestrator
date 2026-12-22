// Fork addition (Crew). A crew session's context for tests that render a member's chat without CrewRoom.
import type { CrewLiveContextValue } from "./CrewLiveContext";

export function crewLiveFixture(overrides: Partial<CrewLiveContextValue> = {}): CrewLiveContextValue {
	return {
		members: [],
		onSelectMember: () => undefined,
		crewMentions: { onQuery: () => undefined, candidates: { people: [], teams: [] }, workspaceName: "Notes" },
		onOpenFiles: () => undefined,
		browserSlot: null,
		onShowBrowser: () => undefined,
		isForCrew: () => false,
		onCrewSend: async () => false,
		checkQueuedEdit: () => undefined,
		sentEditRefusal: () => undefined,
		...overrides,
	};
}
