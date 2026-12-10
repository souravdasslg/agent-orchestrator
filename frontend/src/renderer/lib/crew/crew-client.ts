// Fork addition (Crew). The one door the Crew screens use to reach a crew
// engine: the fake engine in the browser preview, the daemon in the desktop
// app (crew-daemon-client.ts; it serves a project's members so far).
import { createContext, useContext } from "react";
import type {
	CrewAgentFile,
	CrewContextItemInput,
	CrewCopyPart,
	CrewCopyResult,
	CrewJob,
	CrewMember,
	CrewMemoryNote,
	CrewProfile,
	CrewProjectStatus,
	CrewRecord,
	CrewRoomMessage,
	CrewSessionSeat,
} from "../../types/crew";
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
	createJob(projectId: string, text: string, mentions?: readonly string[]): Promise<CrewJob>;
	/** Renames a job (user only). */
	renameJob?(jobId: string, title: string): Promise<CrewJob>;
	/** Archives or unarchives a closed job (user only). */
	archiveJob?(jobId: string, archived?: boolean): Promise<CrewJob>;
	/** Only the user can approve a plan; a message from an agent never does. */
	approvePlan(jobId: string): Promise<CrewJob>;
	/** The user's post; mentions are the member ids its @ chips name (typed @names count too). */
	post(jobId: string, text: string, mentions?: readonly string[]): Promise<CrewRoomMessage>;
	/** Cancels an open job. */
	cancel?(jobId: string, reason?: string): Promise<CrewJob>;
	/** Activates a standby member or adds a roster member onto an open job. */
	callMember?(jobId: string, memberId: string, reason?: string): Promise<CrewJob>;
	/** Passes the shared-checkout pen to another writer on the job. */
	handoff?(jobId: string, toMemberId: string, note?: string): Promise<CrewJob>;
	/** Resolves which crew job a member session belongs to, or null when not a crew job session. */
	getSessionSeat?(sessionId: string): Promise<CrewSessionSeat | null>;
}

/** A project's PM records (decisions, changes, features). */
export interface CrewRecordsClient {
	listRecords(projectId: string, filter?: { kind?: "decision" | "change" | "feature"; status?: string }): Promise<CrewRecord[]>;
	exportRecords(projectId: string): Promise<string[]>;
}

/** Per-project crew rules, pinned context, and cross-project copy. */
export interface CrewProfileClient {
	getProfile(projectId: string): Promise<CrewProfile>;
	saveProfile(projectId: string, input: { instructions: string; context: CrewContextItemInput[] }): Promise<CrewProfile>;
	copyCrew(projectId: string, input: { fromProjectId: string; parts: CrewCopyPart[] }): Promise<CrewCopyResult>;
}

/** Per-project crew memory notes (M-n). */
export interface CrewMemoryClient {
	listMemory(projectId: string, includeArchived?: boolean): Promise<CrewMemoryNote[]>;
	createMemory(projectId: string, input: { text: string; sourceRecordId?: string; jobId?: string; pinned?: boolean }): Promise<CrewMemoryNote>;
	updateMemory(projectId: string, noteId: string, input: { text?: string; pinned?: boolean; archived?: boolean }): Promise<CrewMemoryNote>;
	deleteMemory(projectId: string, noteId: string): Promise<void>;
}

export interface CrewClient extends CrewMembersClient {
	/** Jobs and the room. */
	readonly jobs?: CrewJobsClient;
	/** PM project records (decisions, changes, features). */
	readonly records?: CrewRecordsClient;
	/** Per-project crew rules, pinned context, and copy. */
	readonly profile?: CrewProfileClient;
	/** Per-project crew memory notes. */
	readonly memory?: CrewMemoryClient;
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
		renameJob: async (...args) => (await loadPreviewFake()).renameJob!(...args),
		archiveJob: async (...args) => (await loadPreviewFake()).archiveJob!(...args),
		approvePlan: async (jobId) => {
			const plansFake = (globalThis as { __aoPlansFake?: { approveCrewPlan(id: string): Promise<void> } }).__aoPlansFake;
			try {
				const job = await (await loadPreviewFake()).approvePlan(jobId);
				await plansFake?.approveCrewPlan(jobId);
				return job;
			} catch (err) {
				if (plansFake) {
					await plansFake.approveCrewPlan(jobId);
					const now = new Date().toISOString();
					return {
						id: jobId,
						projectId: "ao-demo",
						title: jobId,
						input: { text: jobId, links: [] },
						branch: "",
						latestSequence: 0,
						phase: "running",
						seats: [],
						tasks: [],
						createdAt: now,
						updatedAt: now,
					};
				}
				throw err;
			}
		},
		post: async (...args) => (await loadPreviewFake()).post(...args),
		cancel: async (...args) => (await loadPreviewFake()).cancel!(...args),
		callMember: async (...args) => (await loadPreviewFake()).callMember!(...args),
		handoff: async (...args) => (await loadPreviewFake()).handoff!(...args),
		getSessionSeat: async (...args) => (await loadPreviewFake()).getSessionSeat!(...args),
	},
	records: {
		listRecords: async (...args) => (await loadPreviewFake()).records!.listRecords(...args),
		exportRecords: async (...args) => (await loadPreviewFake()).records!.exportRecords(...args),
	},
	profile: {
		getProfile: async (...args) => (await loadPreviewFake()).profile!.getProfile(...args),
		saveProfile: async (...args) => (await loadPreviewFake()).profile!.saveProfile(...args),
		copyCrew: async (...args) => (await loadPreviewFake()).profile!.copyCrew(...args),
	},
	memory: {
		listMemory: async (...args) => (await loadPreviewFake()).memory!.listMemory(...args),
		createMemory: async (...args) => (await loadPreviewFake()).memory!.createMemory(...args),
		updateMemory: async (...args) => (await loadPreviewFake()).memory!.updateMemory(...args),
		deleteMemory: async (...args) => (await loadPreviewFake()).memory!.deleteMemory(...args),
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
