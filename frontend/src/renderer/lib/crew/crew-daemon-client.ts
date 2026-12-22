// Fork addition (Crew). The crew client of the desktop app: members, agent
// files, jobs, room, desktop-only plan approval (with per-launch stdin secret),
// and PM records come from the local daemon.
import type { components } from "../../../api/schema";
import { AoError } from "../../../../../packages/shared/telemetry/ao-error";
import { CREW_APPROVAL_HEADER } from "../../../shared/crew-approval";
import type { CrewAuthor, CrewJob, CrewProjectStatus, CrewRoomMessage, CrewSeat, CrewSeatState } from "../../types/crew";
import { apiClient } from "../api-client";
import { apiErrorException } from "../api-error-exception";
import type { CrewClient, CrewJobsClient, CrewMemoryClient, CrewProfileClient, CrewRecordsClient } from "./crew-client";

type ApiJob = components["schemas"]["ControllersCrewJobView"];
type ApiSeat = components["schemas"]["ControllersCrewSeatView"];
type ApiMessage = components["schemas"]["ControllersCrewRoomMessageView"];

/** Bounded FIFO cache mapping jobId -> projectId so job-scoped calls can address the daemon's project-scoped routes without growing unbounded. */
const MAX_JOB_PROJECT_CACHE = 256;
const jobProjectCache = new Map<string, string>();

export function rememberJobProject(jobId: string, projectId: string): void {
	if (!jobId || !projectId) return;
	if (jobProjectCache.has(jobId)) jobProjectCache.delete(jobId);
	jobProjectCache.set(jobId, projectId);
	while (jobProjectCache.size > MAX_JOB_PROJECT_CACHE) {
		const oldest = jobProjectCache.keys().next().value;
		if (oldest === undefined) break;
		jobProjectCache.delete(oldest);
	}
}

export function clearJobProjectCacheForTest(): void {
	jobProjectCache.clear();
}

export function jobProjectCacheSizeForTest(): number {
	return jobProjectCache.size;
}

function mapSeat(seat: ApiSeat): CrewSeat {
	const state: CrewSeatState = seat.state === "needs_you" ? "waiting" : seat.state;
	const waiting = seat.waiting ?? (seat.state === "needs_you" ? { kind: "input" as const } : undefined);
	return {
		memberId: seat.memberId,
		...(seat.sessionId ? { sessionId: seat.sessionId } : {}),
		state,
		...(seat.doing ? { doing: seat.doing } : {}),
		...(waiting ? { waiting } : {}),
		...(seat.standby ? { standby: true } : {}),
		...(seat.splitBranch ? { splitBranch: seat.splitBranch } : {}),
		...(seat.lastActivityAt ? { lastActivityAt: seat.lastActivityAt } : {}),
		...(seat.harness ? { harness: seat.harness } : {}),
		...(seat.observedModel ? { observedModel: seat.observedModel } : {}),
		...(seat.observedEffort ? { observedEffort: seat.observedEffort } : {}),
		...(seat.configuredModel ? { configuredModel: seat.configuredModel } : {}),
		...(seat.configuredEffort ? { configuredEffort: seat.configuredEffort } : {}),
	};
}

function mapJob(job: ApiJob): CrewJob {
	rememberJobProject(job.id, job.projectId);
	return {
		id: job.id,
		projectId: job.projectId,
		title: job.title,
		titleSource: job.titleSource,
		input: {
			text: job.input.text,
			links: job.input.links.map((link) => ({
				url: link.url,
				kind: link.kind === "figma" || link.kind === "github" ? link.kind : "other",
			})),
		},
		phase: job.phase,
		...(job.plan ? { plan: { summary: job.plan.summary, steps: job.plan.steps, ...(job.plan.pmBrief ? { pmBrief: job.plan.pmBrief } : {}), ...(job.plan.approvedAt ? { approvedAt: job.plan.approvedAt } : {}) } } : {}),
		seats: job.seats.map(mapSeat),
		tasks: job.tasks.map((task) => ({
			id: task.id,
			jobId: task.jobId,
			title: task.title,
			...(task.assigneeId ? { assigneeId: task.assigneeId } : {}),
			state: task.state,
			updatedAt: task.updatedAt,
		})),
		branch: job.branch,
		...(job.ownerSessionId ? { ownerSessionId: job.ownerSessionId } : {}),
		...(job.pen ? { pen: job.pen } : {}),
		...(job.penQueue && job.penQueue.length > 0 ? { penQueue: job.penQueue.map((item) => ({ memberId: item.memberId })) } : {}),
		...(job.prUrl ? { prUrl: job.prUrl } : {}),
		...(job.prNumber ? { prNumber: job.prNumber } : {}),
		...(job.splits && job.splits.length > 0 ? { splits: job.splits.map((sp) => ({ memberId: sp.memberId, branch: sp.branch, merged: sp.merged })) } : {}),
		...(job.agentMsgCount !== undefined ? { agentMsgCount: job.agentMsgCount } : {}),
		...(job.agentMsgBudget !== undefined ? { agentMsgBudget: job.agentMsgBudget } : {}),
		...(job.budgetBlocked && job.budgetBlocked.length > 0 ? { budgetBlocked: [...job.budgetBlocked] } : {}),
		latestSequence: job.latestSequence,
		...(job.archivedAt ? { archivedAt: job.archivedAt } : {}),
		...(job.pausedAt ? { pausedAt: job.pausedAt } : {}),
		createdAt: job.createdAt,
		updatedAt: job.updatedAt,
	};
}

function mapAuthor(author: ApiMessage["author"]): CrewAuthor {
	if (author.kind === "member" && author.memberId) return { kind: "member", memberId: author.memberId };
	if (author.kind === "user") return { kind: "user" };
	return { kind: "system" };
}

function mapMessage(msg: ApiMessage): CrewRoomMessage {
	return {
		id: msg.id,
		jobId: msg.jobId,
		sequence: msg.sequence,
		createdAt: msg.createdAt,
		author: mapAuthor(msg.author),
		kind: msg.kind,
		text: msg.text,
		mentions: msg.mentions ?? [],
		...(msg.handoff ? { handoff: { toId: msg.handoff.toId, ...(msg.handoff.taskId ? { taskId: msg.handoff.taskId } : {}) } } : {}),
		...(msg.suppressed ? { suppressed: true } : {}),
	};
}

async function resolveProjectId(jobId: string): Promise<string> {
	const cached = jobProjectCache.get(jobId);
	if (cached) return cached;
	const { data, error } = await apiClient.GET("/api/v1/projects");
	if (error || !data) throw apiErrorException(error);
	const projects = data.projects ?? [];
	const results = await Promise.all(
		projects.map((project) =>
			apiClient.GET("/api/v1/projects/{id}/crew/jobs", { params: { path: { id: project.id } } }).catch(() => ({ data: undefined })),
		),
	);
	let match: string | undefined;
	for (const res of results) {
		for (const job of res.data?.jobs ?? []) {
			rememberJobProject(job.id, job.projectId);
			if (job.id === jobId) match = job.projectId;
		}
	}
	if (match) return match;
	throw new AoError("CREW_JOB_NOT_FOUND", `Unknown crew job "${jobId}"`);
}

async function readApprovalSecret(): Promise<string | null> {
	if (typeof window === "undefined" || !window.aoCrewApproval) return null;
	try {
		return await window.aoCrewApproval.getSecret();
	} catch {
		return null;
	}
}

const daemonJobsClient: CrewJobsClient = {
	async status(projectIds) {
		const { data, error } = await apiClient.GET("/api/v1/crew/status", {
			params: { query: projectIds.length > 0 ? { projectIds: projectIds.join(",") } : {} },
		});
		if (error || !data) throw apiErrorException(error);
		return data.statuses.map((p): CrewProjectStatus => ({
			projectId: p.projectId,
			working: p.working,
			waitingForYou: p.waitingForYou,
			openJobs: p.openJobs,
			members: p.members.map((m) => ({ memberId: m.memberId, look: m.look, name: m.name })),
		}));
	},
	async listJobs(projectId) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/crew/jobs", {
			params: { path: { id: projectId } },
		});
		if (error || !data) throw apiErrorException(error);
		return data.jobs.map(mapJob);
	},
	async getRoom(jobId, afterSequence) {
		const projectId = await resolveProjectId(jobId);
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/crew/jobs/{jobId}/room", {
			params: {
				path: { id: projectId, jobId },
				...(afterSequence && afterSequence > 0 ? { query: { after: afterSequence } } : {}),
			},
		});
		if (error || !data) throw apiErrorException(error);
		return data.messages.map(mapMessage);
	},
	async createJob(projectId, text, mentions) {
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/crew/jobs", {
			params: { path: { id: projectId } },
			body: { text, ...(mentions && mentions.length > 0 ? { mentions: [...mentions] } : {}) },
		});
		if (error || !data) throw apiErrorException(error);
		return mapJob(data);
	},
	async renameJob(jobId, title) {
		const projectId = await resolveProjectId(jobId);
		const { data, error } = await apiClient.PATCH("/api/v1/projects/{id}/crew/jobs/{jobId}", {
			params: { path: { id: projectId, jobId } },
			body: { title },
		});
		if (error || !data) throw apiErrorException(error);
		return mapJob(data);
	},
	async archiveJob(jobId, archived = true) {
		const projectId = await resolveProjectId(jobId);
		const { data, error } = await apiClient.PATCH("/api/v1/projects/{id}/crew/jobs/{jobId}", {
			params: { path: { id: projectId, jobId } },
			body: { archived },
		});
		if (error || !data) throw apiErrorException(error);
		return mapJob(data);
	},
	async approvePlan(jobId) {
		const projectId = await resolveProjectId(jobId);
		const secret = await readApprovalSecret();
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/crew/jobs/{jobId}/approve", {
			params: { path: { id: projectId, jobId } },
			headers: secret ? { [CREW_APPROVAL_HEADER]: secret } : undefined,
		});
		if (error || !data) throw apiErrorException(error);
		return mapJob(data);
	},
	async post(jobId, text, mentions, clientMessageId) {
		const projectId = await resolveProjectId(jobId);
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/crew/jobs/{jobId}/room", {
			params: { path: { id: projectId, jobId } },
			body: { text, ...(mentions && mentions.length > 0 ? { mentions: [...mentions] } : {}), ...(clientMessageId ? { clientMessageId } : {}) },
		});
		if (error || !data) throw apiErrorException(error);
		return mapMessage(data);
	},
	async cancel(jobId, reason) {
		const projectId = await resolveProjectId(jobId);
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/crew/jobs/{jobId}/cancel", {
			params: { path: { id: projectId, jobId } },
			body: reason ? { reason } : {},
		});
		if (error || !data) throw apiErrorException(error);
		return mapJob(data);
	},
	async pauseJob(jobId) {
		const projectId = await resolveProjectId(jobId);
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/crew/jobs/{jobId}/pause", {
			params: { path: { id: projectId, jobId } },
		});
		if (error || !data) throw apiErrorException(error);
		return mapJob(data);
	},
	async resumeJob(jobId) {
		const projectId = await resolveProjectId(jobId);
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/crew/jobs/{jobId}/resume", {
			params: { path: { id: projectId, jobId } },
		});
		if (error || !data) throw apiErrorException(error);
		return mapJob(data);
	},
	async callMember(jobId, memberId, note) {
		const projectId = await resolveProjectId(jobId);
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/crew/jobs/{jobId}/call", {
			params: { path: { id: projectId, jobId } },
			body: { memberId, ...(note ? { note } : {}) },
		});
		if (error || !data) throw apiErrorException(error);
		return mapJob(data);
	},
	async handoff(jobId, toMemberId, note) {
		const projectId = await resolveProjectId(jobId);
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/crew/jobs/{jobId}/handoff", {
			params: { path: { id: projectId, jobId } },
			body: { toMemberId, ...(note ? { note } : {}) },
		});
		if (error || !data) throw apiErrorException(error);
		return mapJob(data);
	},
	async getSessionSeat(sessionId) {
		const { data, response } = await apiClient.GET("/api/v1/sessions/{sessionId}/crew-seat", {
			params: { path: { sessionId } },
		});
		if (response.status === 404 || !data) return null;
		rememberJobProject(data.jobId, data.projectId);
		return { projectId: data.projectId, jobId: data.jobId, memberId: data.memberId };
	},
};

const daemonRecordsClient: CrewRecordsClient = {
	async listRecords(projectId, filter) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/crew/records", {
			params: {
				path: { id: projectId },
				query: {
					...(filter?.kind ? { kind: filter.kind } : {}),
					...(filter?.status ? { status: filter.status } : {}),
				},
			},
		});
		if (error || !data) throw apiErrorException(error);
		return data.records;
	},
	async exportRecords(projectId) {
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/crew/records/export", {
			params: { path: { id: projectId } },
		});
		if (error || !data) throw apiErrorException(error);
		return data.files;
	},
};

const daemonProfileClient: CrewProfileClient = {
	async getProfile(projectId) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/crew/profile", {
			params: { path: { id: projectId } },
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	async saveProfile(projectId, input) {
		const { data, error } = await apiClient.PUT("/api/v1/projects/{id}/crew/profile", {
			params: { path: { id: projectId } },
			body: input,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	async copyCrew(projectId, input) {
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/crew/copy", {
			params: { path: { id: projectId } },
			body: input,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
};

const daemonMemoryClient: CrewMemoryClient = {
	async listMemory(projectId, includeArchived) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/crew/memory", {
			params: {
				path: { id: projectId },
				...(includeArchived ? { query: { archived: "1" } } : {}),
			},
		});
		if (error || !data) throw apiErrorException(error);
		return data.notes;
	},
	async createMemory(projectId, input) {
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/crew/memory", {
			params: { path: { id: projectId } },
			body: input,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	async updateMemory(projectId, noteId, input) {
		const { data, error } = await apiClient.PATCH("/api/v1/projects/{id}/crew/memory/{noteId}", {
			params: { path: { id: projectId, noteId } },
			body: input,
		});
		if (error || !data) throw apiErrorException(error);
		return data;
	},
	async deleteMemory(projectId, noteId) {
		const { error } = await apiClient.DELETE("/api/v1/projects/{id}/crew/memory/{noteId}", {
			params: { path: { id: projectId, noteId } },
		});
		if (error) throw apiErrorException(error);
	},
};

export const daemonCrewClient: CrewClient = {
	liveEvents: true,
	async listMembers(projectId) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/crew", { params: { path: { id: projectId } } });
		if (error || !data) throw apiErrorException(error);
		return data.members;
	},
	async saveMembers(projectId, members) {
		const { data, error } = await apiClient.PUT("/api/v1/projects/{id}/crew", { params: { path: { id: projectId } }, body: { members } });
		if (error || !data) throw apiErrorException(error);
		return data.members;
	},
	async listAgentFiles(projectId) {
		const { data, error } = await apiClient.GET("/api/v1/projects/{id}/crew/importable", { params: { path: { id: projectId } } });
		if (error || !data) throw apiErrorException(error);
		return data.files;
	},
	async importMember(projectId, path, look) {
		const { data, error } = await apiClient.POST("/api/v1/projects/{id}/crew/import", { params: { path: { id: projectId } }, body: { path, look } });
		if (error || !data) throw apiErrorException(error);
		return data.members;
	},
	jobs: daemonJobsClient,
	records: daemonRecordsClient,
	profile: daemonProfileClient,
	memory: daemonMemoryClient,
};
