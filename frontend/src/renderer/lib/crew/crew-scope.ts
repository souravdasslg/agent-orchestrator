// Fork addition (Crew). Where crews show: which projects can have one, and the
// one switch every crew hook in an upstream screen goes through.
import { CLOUD_PROJECT_KIND, isScratchpadWorkspace, STANDALONE_WORKSPACE_ID, type WorkspaceSummary } from "../../types/workspace";
import { crewSettingsEnabled, crewUiEnabled } from "./crew-flag";

export type CrewProjectFields = Pick<WorkspaceSummary, "id" | "hostId" | "kind" | "shared" | "standaloneAgent">;

/**
 * A local project's own repository, not a standalone chat or scratchpad, nor a
 * shared, remote or cloud project: the only kind that has a crew.
 */
function crewProject(workspace: CrewProjectFields | undefined): workspace is CrewProjectFields {
	return workspace !== undefined
		&& workspace.id !== STANDALONE_WORKSPACE_ID
		&& !isScratchpadWorkspace(workspace)
		&& !workspace.shared
		&& !workspace.hostId
		&& workspace.kind !== CLOUD_PROJECT_KIND;
}

/** Whether the project's crew jobs and room show here. */
export function crewAvailable(workspace: CrewProjectFields | undefined): boolean {
	return crewUiEnabled() && crewProject(workspace);
}

/** Whether the project's settings have a Crew section here. */
export function crewSettingsAvailable(workspace: CrewProjectFields | undefined): boolean {
	return crewSettingsEnabled() && crewProject(workspace);
}

/**
 * Picks a crew hook once, as the app loads: the live one while crews are on,
 * otherwise a stand-in that runs no hooks, so upstream's screens pay nothing
 * for crews they don't show. The choice never changes while the app runs.
 */
export function whenCrewUi<Hook>(live: Hook, off: Hook): Hook {
	return crewUiEnabled() ? live : off;
}

/** whenCrewUi for the Crew settings section, which also runs in the desktop app. */
export function whenCrewSettings<Hook>(live: Hook, off: Hook): Hook {
	return crewSettingsEnabled() ? live : off;
}
