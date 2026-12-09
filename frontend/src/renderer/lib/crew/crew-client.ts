// Fork addition (Crew). The one door the Crew screens use to reach a crew
// engine: the fake engine in the browser preview, the daemon in the desktop
// app (crew-daemon-client.ts; it serves a project's members so far).
import { createContext, useContext } from "react";
import type { CrewAgentFile, CrewJob, CrewMember, CrewProjectStatus, CrewRecord, CrewRoomMessage, CrewSessionSeat } from "../../types/crew";
import { usesPreviewWorkspaceData } from "../preview-mode";
import { daemonCrewClient } from "./crew-daemon-client";
import type { CrewFake } from "./crew-fake";
import { readCrewPref } from "./crew-prefs";

/** A project's crew, which every crew engine serves. */
export interface CrewMembersClient {
	listMembers(projectId: string): Promise<CrewMember[]>;
	/** Saves the whole roster in its new order; a member with an empty id is new and gets one. */
	saveMembers(projectId: string, members: CrewMember[]): Promise<CrewMember[]>;
	/** The helpers in the project's .claude/agents, to bring in as members. */
	listAgentFiles(projectId: string): Promise<CrewAgentFile[]>;
	/** Takes one agent file in as a new member under a free name, with the look the app picked, and answers with the crew. */
	importMember(projectId: string, path: string, look: string): Promise<CrewMember[]>;
}

/** A crew's jobs and their rooms. */
export interface CrewJobsClient {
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
	/** Cancels an open job. */
	cancel?(jobId: string, reason?: string): Promise<CrewJob>;
	/** Resolves which crew job a member session belongs to, or null when not a crew job session. */
	getSessionSeat?(sessionId: string): Promise<CrewSessionSeat | null>;
}

/** A project's PM records (decisions, changes, features). */
export interface CrewRecordsClient {
	listRecords(projectId: string, filter?: { kind?: "decision" | "change" | "feature"; status?: string }): Promise<CrewRecord[]>;
	exportRecords(projectId: string): Promise<string[]>;
}

export interface CrewClient extends CrewMembersClient {
	/** Jobs and the room. */
	readonly jobs?: CrewJobsClient;
	/** PM project records (decisions, changes, features). */
	readonly records?: CrewRecordsClient;
	/** True when backed by live daemon SSE events instead of the preview fake. */
	readonly liveEvents?: boolean;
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
	importMember: async (...args) => (await loadPreviewFake()).importMember(...args),
	jobs: {
		status: async (...args) => (await loadPreviewFake()).status(...args),
		listJobs: async (...args) => (await loadPreviewFake()).listJobs(...args),
		getRoom: async (...args) => (await loadPreviewFake()).getRoom(...args),
		createJob: async (...args) => (await loadPreviewFake()).createJob(...args),
		approvePlan: async (...args) => (await loadPreviewFake()).approvePlan(...args),
		post: async (...args) => (await loadPreviewFake()).post(...args),
	},
};

/**
 * Which engine the app's crew screens use: the preview's projects are its own
 * mock list, which the daemon doesn't know, so the preview keeps the fake. A
 * development build of the desktop app runs the fake too when asked (localStorage
 * "ao.crew.engine" = "sample"), on its real projects, members included, so Studio
 * and its window can be tried before the daemon runs jobs. Each app window then
 * runs a sample crew of its own.
 */
export function crewEngineFor({ preview, dev, asked }: { preview: boolean; dev: boolean; asked: string | null }): "sample" | "daemon" {
	return preview || (dev && asked === "sample") ? "sample" : "daemon";
}

/** The app's crew engine, chosen once as it loads. */
export const appCrewClient: CrewClient = crewEngineFor({ preview: usesPreviewWorkspaceData, dev: import.meta.env.DEV, asked: readCrewPref("ao.crew.engine") }) === "sample"
	? previewCrewClient
	: daemonCrewClient;

/** Tests and stories provide their own client; the app uses the preview's fake or the daemon. */
export const CrewClientContext = createContext<CrewClient | null>(null);

export function useCrewClient(): CrewClient {
	return useContext(CrewClientContext) ?? appCrewClient;
}
