// Fork addition (Crew). Where crews show: which projects can have one, and the
// one switch every crew hook in an upstream screen goes through.
import { CLOUD_PROJECT_KIND, isScratchpadWorkspace, STANDALONE_WORKSPACE_ID, type WorkspaceSummary } from "../../types/workspace";
import { crewUiEnabled } from "./crew-flag";

export type CrewProjectFields = Pick<WorkspaceSummary, "id" | "hostId" | "kind" | "shared" | "standaloneAgent">;

/**
 * Whether the project can have a crew here: crews are on, and it is a local
 * project's own repository, not a standalone chat or scratchpad, nor a shared,
 * remote or cloud project.
 */
export function crewAvailable(workspace: CrewProjectFields | undefined): boolean {
	return crewUiEnabled()
		&& workspace !== undefined
		&& workspace.id !== STANDALONE_WORKSPACE_ID
		&& !isScratchpadWorkspace(workspace)
		&& !workspace.shared
		&& !workspace.hostId
		&& workspace.kind !== CLOUD_PROJECT_KIND;
}

/**
 * Picks a crew hook once, as the app loads: the live one while crews are on,
 * otherwise a stand-in that runs no hooks, so upstream's screens pay nothing
 * for crews they don't show. The choice never changes while the app runs.
 */
export function whenCrewUi<Hook>(live: Hook, off: Hook): Hook {
	return crewUiEnabled() ? live : off;
}
