// Fork addition (Crew). The one door the Crew screens use to reach a crew
// engine. Today the default is the fake engine in the browser preview; when the
// daemon serves crews, only this file changes, to call it through apiClient
// (planned routes: /api/v1/projects/{projectId}/crew/...).
import { createContext, useContext } from "react";
import type { CrewAgentFile, CrewJob, CrewMember, CrewProjectStatus, CrewRoomMessage } from "../../types/crew";
import type { CrewFake } from "./crew-fake";
import { readCrewPref } from "./crew-prefs";

export interface CrewClient {
	listMembers(projectId: string): Promise<CrewMember[]>;
	/** Saves the whole roster in its new order. */
	saveMembers(projectId: string, members: CrewMember[]): Promise<CrewMember[]>;
	/** The helpers in the project's .claude/agents, to bring in as members. */
	listAgentFiles(projectId: string): Promise<CrewAgentFile[]>;
	/** One call for every project row in the sidebar. */
	status(projectIds: string[]): Promise<CrewProjectStatus[]>;
	/** Newest first. */
	listJobs(projectId: string): Promise<CrewJob[]>;
	/** The room's messages after a sequence, oldest first. */
	getRoom(jobId: string, afterSequence?: number): Promise<CrewRoomMessage[]>;
	createJob(projectId: string, text: string): Promise<CrewJob>;
	/** Only the user can approve a plan; a message from an agent never does. */
	approvePlan(jobId: string): Promise<CrewJob>;
	/** The user's post; mentions are the member ids its @ chips name (typed @names count too). */
	post(jobId: string, text: string, mentions?: readonly string[]): Promise<CrewRoomMessage>;
}

declare global {
	interface Window {
		/** The preview's fake crew engine, for screenshots and tests. */
		__aoCrewFake?: CrewFake;
	}
}

let previewFake: Promise<CrewFake> | null = null;

function loadPreviewFake(): Promise<CrewFake> {
	previewFake ??= import("./crew-fake").then(({ createCrewFake }) => {
		const fake = createCrewFake({ autoAdvanceMs: autoAdvanceMs() });
		if (typeof window !== "undefined") window.__aoCrewFake = fake;
		return fake;
	});
	return previewFake;
}

/** Tests turn the clock off with localStorage "ao.crew.autoplay" = "0" and step by hand. */
function autoAdvanceMs(): number | null {
	return readCrewPref("ao.crew.autoplay") === "0" ? null : 2_500;
}

/** The preview's client: every call waits for the fake engine to load once. */
export const previewCrewClient: CrewClient = {
	listMembers: async (...args) => (await loadPreviewFake()).listMembers(...args),
	saveMembers: async (...args) => (await loadPreviewFake()).saveMembers(...args),
	listAgentFiles: async (...args) => (await loadPreviewFake()).listAgentFiles(...args),
	status: async (...args) => (await loadPreviewFake()).status(...args),
	listJobs: async (...args) => (await loadPreviewFake()).listJobs(...args),
	getRoom: async (...args) => (await loadPreviewFake()).getRoom(...args),
	createJob: async (...args) => (await loadPreviewFake()).createJob(...args),
	approvePlan: async (...args) => (await loadPreviewFake()).approvePlan(...args),
	post: async (...args) => (await loadPreviewFake()).post(...args),
};

/** Tests and stories provide their own client; the app uses the preview's. */
export const CrewClientContext = createContext<CrewClient | null>(null);

export function useCrewClient(): CrewClient {
	return useContext(CrewClientContext) ?? previewCrewClient;
}
