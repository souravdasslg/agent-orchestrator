// Fork addition (Crew). Where crews show: which projects can have one, which
// parts the app's crew engine serves, and the one switch every crew hook in an
// upstream screen goes through.
import { CLOUD_PROJECT_KIND, isScratchpadWorkspace, STANDALONE_WORKSPACE_ID, type WorkspaceSummary } from "../../types/workspace";
import { appCrewClient } from "./crew-client";
import { crewEnabled } from "./crew-flag";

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

/** The parts of a crew a screen shows: its settings, or its jobs and room. */
export type CrewPart = "settings" | "jobs";

/** Whether crews are on and the app's crew engine serves the part; fixed while the app runs. */
function crewServes(part: CrewPart): boolean {
	return crewEnabled() && (part === "settings" || appCrewClient.servesJobs);
}

/** Whether a part of the project's crew shows here. */
export function crewAvailable(workspace: CrewProjectFields | undefined, part: CrewPart): boolean {
	return crewServes(part) && crewProject(workspace);
}

/**
 * Picks a crew hook once, as the app loads: the live one while the part
 * shows, otherwise a stand-in that runs no hooks, so upstream's screens pay
 * nothing for crews they don't show. The choice never changes while the app
 * runs.
 */
export function whenCrew<Hook>(part: CrewPart, live: Hook, off: Hook): Hook {
	return crewServes(part) ? live : off;
}
