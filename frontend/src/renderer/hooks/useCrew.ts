// Fork addition (Crew). Queries and actions for the Crew screens. They poll
// until the daemon has a live crew event to invalidate them with.
import { type QueryClient, type QueryObserverResult, queryOptions, skipToken, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AoError } from "../../../../packages/shared/telemetry/ao-error";
import type { CrewContextItemInput, CrewCopyPart, CrewJob, CrewMember, CrewRoomMessage, CrewSeat } from "../types/crew";
import type { WorkspaceSession, WorkspaceSummary } from "../types/workspace";
import { type CrewClient, type CrewJobsClient, type CrewMemoryClient, type CrewProfileClient, useCrewClient } from "../lib/crew/crew-client";
import { crewProjectsWith } from "../lib/crew/crew-events";
import { type CrewRooms, isOpenJob, roomLags } from "../lib/crew/crew-jobs";
import { crewAvailable, whenCrew } from "../lib/crew/crew-scope";
export type { CrewRooms };
import { refetchWhenOlderThan } from "../lib/refetch-when-older-than";
import { PLANS_QUERY_ROOT } from "../lib/plans/plans-keys";
import { apiErrorMessage } from "../lib/api-client";
import { resumeAgentOnOpen } from "./useCanResumeAgent";
import { workspaceQueryKey, workspaceQueryOptions } from "./useWorkspaceQuery";

export const crewQueryRoot = ["crew"] as const;

/** What each crew query reads; an action names the ones it changes. */
type CrewRead = "members" | "status" | "jobs" | "room" | "agent-files" | "records" | "profile" | "memory";

const crewKey = (read: CrewRead, id: string) => [...crewQueryRoot, read, id] as const;

/** Safety-net refresh interval when live SSE invalidation (`crew_updated`) is active. */
const LIVE_SAFETY_POLL_MS = 30_000;

/**
 * A polled read in preview/sample mode, or SSE-driven with a slow safety-net
 * poll when backed by the daemon's `crew_updated` event stream.
 */
function polled(intervalMs: number, liveEvents?: boolean) {
	const effectiveMs = liveEvents ? LIVE_SAFETY_POLL_MS : intervalMs;
	return { refetchInterval: effectiveMs, staleTime: Number.POSITIVE_INFINITY, refetchOnMount: refetchWhenOlderThan(effectiveMs) };
}

/** Merges incremental messages (`afterSequence`) onto cached room messages without duplicates. */
function mergeRoomMessages(existing: readonly CrewRoomMessage[] | undefined, incoming: readonly CrewRoomMessage[]): CrewRoomMessage[] {
	if (!existing || existing.length === 0) return [...incoming];
	if (incoming.length === 0) return [...existing];
	const bySeq = new Map<number, CrewRoomMessage>();
	for (const msg of existing) bySeq.set(msg.sequence, msg);
	for (const msg of incoming) bySeq.set(msg.sequence, msg);
	return [...bySeq.values()].sort((a, b) => a.sequence - b.sequence);
}

export function useCrewMembers(projectId: string, enabled = true) {
	const client = useCrewClient();
	return useQuery({
		queryKey: crewKey("members", projectId),
		queryFn: () => client.listMembers(projectId),
		enabled,
	});
}

/** The engine's jobs, for a read that waits until there are some: none from an engine that runs no jobs. */
function useJobsClient(enabled: boolean): CrewJobsClient | undefined {
	const jobs = useCrewClient().jobs;
	return enabled ? jobs : undefined;
}

/** The sidebar line's status for one project. */
export function useCrewStatus(projectId: string, enabled = true) {
	const client = useCrewClient();
	const jobs = useJobsClient(enabled);
	return useQuery({
		queryKey: crewKey("status", projectId),
		queryFn: jobs ? async () => (await jobs.status([projectId]))[0] : skipToken,
		...polled(2_500, client.liveEvents),
	});
}

function useJobsQuery(projectId: string, enabled: boolean) {
	const client = useCrewClient();
	const jobs = useJobsClient(enabled);
	return queryOptions({
		queryKey: crewKey("jobs", projectId),
		queryFn: jobs ? () => jobs.listJobs(projectId) : skipToken,
		...polled(1_500, client.liveEvents),
	});
}

export function useCrewJobs(projectId: string, enabled = true) {
	return useQuery(useJobsQuery(projectId, enabled));
}

/** When the crew job a plan belongs to was paused; undefined while it runs, and for any other plan. */
export function useCrewJobPausedAt(plan: { source?: string; projectId?: string; jobId?: string } | undefined): string | undefined {
	const { projectId = "", jobId = "" } = plan?.source === "crew" ? plan : {};
	const select = useCallback((jobs: CrewJob[]) => jobs.find((job) => job.id === jobId && isOpenJob(job))?.pausedAt, [jobId]);
	return useQuery({ ...useJobsQuery(projectId, Boolean(projectId && jobId)), select }).data;
}

const ROOM_POLL_MS = 1_500;

function roomRead(jobs: CrewJobsClient | undefined, jobId: string, queryClient: QueryClient) {
	return queryOptions({
		queryKey: crewKey("room", jobId),
		queryFn: jobs
			? async () => {
					const cached = queryClient.getQueryData<CrewRoomMessage[]>(crewKey("room", jobId));
					const after = cached?.at(-1)?.sequence;
					if (after && after > 0) {
						const delta = await jobs.getRoom(jobId, after);
						return mergeRoomMessages(cached, delta);
					}
					return jobs.getRoom(jobId);
				}
			: skipToken,
	});
}

function roomQuery(jobs: CrewJobsClient | undefined, jobId: string, queryClient: QueryClient, liveEvents?: boolean) {
	return queryOptions({ ...roomRead(jobs, jobId, queryClient), ...polled(ROOM_POLL_MS, liveEvents) });
}

/** The room stays live after the job is done: replies to the user's @mentions still arrive. */
export function useCrewRoom(jobId: string) {
	const client = useCrewClient();
	const queryClient = useQueryClient();
	return useQuery(roomQuery(useJobsClient(true), jobId, queryClient, client.liveEvents));
}

/**
 * Several jobs' rooms, for a screen that reads the jobs list: a room is read
 * again only when its job reports a message the room lacks (latestSequence),
 * at once, then every poll until it has it (a read that started before the
 * post may come back without it). Rooms open elsewhere (CrewRoom, the feed
 * line) keep their own polling on the same cache.
 */
export function useCrewRooms(jobs: ReadonlyArray<Pick<CrewJob, "id" | "latestSequence">>): CrewRooms {
	const client = useJobsClient(true);
	const queryClient = useQueryClient();
	// Entries, not a Map: the combined result is structurally shared, so it keeps its identity while no room changed.
	const combine = useCallback((results: ReadonlyArray<QueryObserverResult<CrewRoomMessage[]>>) => jobs.map((job, index) => [job.id, results[index]?.data] as const), [jobs]);
	const entries = useQueries({
		queries: jobs.map(({ id, latestSequence }) => queryOptions({
			...roomRead(client, id, queryClient),
			staleTime: Number.POSITIVE_INFINITY,
			// Polled while it lags its job, or has not loaded: a failed first read is tried again on the poll's beat.
			refetchInterval: (query) => (!query.state.data || roomLags(query.state.data, latestSequence) ? ROOM_POLL_MS : false),
		})),
		combine,
	});
	const rooms = useMemo(() => new Map(entries), [entries]);
	const askedFor = useRef(new Map<string, number>());
	useEffect(() => {
		for (const { id, latestSequence } of jobs) {
			const room = rooms.get(id);
			if (!roomLags(room, latestSequence) || askedFor.current.get(id) === latestSequence) continue;
			askedFor.current.set(id, latestSequence);
			// A read already under way is kept: the poll catches whatever it missed.
			void queryClient.invalidateQueries({ queryKey: crewKey("room", id), exact: true }, { cancelRefetch: false });
		}
	}, [jobs, rooms, queryClient]);
	return rooms;
}

/** The helpers in the project's .claude/agents, read when the import list opens. */
export function useCrewAgentFiles(projectId: string, enabled: boolean) {
	const client = useCrewClient();
	return useQuery({
		queryKey: crewKey("agent-files", projectId),
		queryFn: () => client.listAgentFiles(projectId),
		enabled,
	});
}

/** Reads one project's data again (one job's, for a room), or everyone's where it is not known whose changed. */
function reread(queryClient: QueryClient, read: CrewRead, id: string | undefined) {
	return queryClient.invalidateQueries({ queryKey: id ? crewKey(read, id) : [...crewQueryRoot, read] });
}

interface CrewActionOptions<Arg, Result> {
	/** The project the action changes, or the one job: nothing of another project is read again. */
	projectId?: string;
	jobId?: (arg: Arg) => string;
	onSuccess?: (queryClient: QueryClient, result: Result) => Promise<unknown>;
	refreshOnError?: boolean;
}

/** A crew action that refreshes only the reads it changes, after its own onSuccess. */
function useCrewAction<Arg, Result>(
	run: (client: CrewClient, arg: Arg) => Promise<Result>,
	changes: readonly CrewRead[],
	{ projectId, jobId, onSuccess, refreshOnError = false }: CrewActionOptions<Arg, Result> = {},
) {
	const client = useCrewClient();
	const queryClient = useQueryClient();
	const refresh = (arg: Arg) => {
		const changedJob = jobId?.(arg);
		const changedProject = projectId ?? (changedJob && crewProjectsWith(queryClient, (job) => job.id === changedJob)[0]);
		return changes.map((read) => reread(queryClient, read, read === "room" ? changedJob : changedProject));
	};
	return useMutation({
		mutationFn: (arg: Arg) => run(client, arg),
		onSuccess: (result, arg) => Promise.all([onSuccess?.(queryClient, result), ...refresh(arg)]),
		onError: (_error, arg) => {
			if (refreshOnError) void Promise.all(refresh(arg));
		},
	});
}

/** Only screens that show jobs (useCrewJobsAvailable) act on them. */
function jobsOf(client: CrewClient): CrewJobsClient {
	if (!client.jobs) throw new AoError("CREW_JOBS_NOT_SERVED", "This crew engine runs no jobs");
	return client.jobs;
}

const jobIdOf = (input: { jobId: string }) => input.jobId;

export function useCreateCrewJob(projectId: string) {
	return useCrewAction(
		(client, input: string | { text: string; mentions?: readonly string[] }) => {
			if (typeof input === "string") return jobsOf(client).createJob(projectId, input);
			return jobsOf(client).createJob(projectId, input.text, input.mentions);
		},
		["jobs", "status"],
		{ projectId },
	);
}

export function useRenameCrewJob() {
	return useCrewAction((client, input: { jobId: string; title: string }) => {
		const jobs = jobsOf(client);
		if (!jobs.renameJob) throw new AoError("CREW_JOBS_NOT_SERVED", "This crew engine does not rename jobs");
		return jobs.renameJob(input.jobId, input.title);
	}, ["jobs", "status"], { jobId: jobIdOf });
}

export function useArchiveCrewJob() {
	return useCrewAction((client, input: { jobId: string; archived?: boolean }) => {
		const jobs = jobsOf(client);
		if (!jobs.archiveJob) throw new AoError("CREW_JOBS_NOT_SERVED", "This crew engine does not archive jobs");
		return jobs.archiveJob(input.jobId, input.archived ?? true);
	}, ["jobs", "status"], { jobId: jobIdOf });
}

export function useApproveCrewPlan() {
	return useCrewAction(
		(client, jobId: string) => jobsOf(client).approvePlan(jobId),
		["jobs", "room", "status"],
		{ jobId: (jobId) => jobId, onSuccess: (queryClient) => queryClient.invalidateQueries({ queryKey: PLANS_QUERY_ROOT }) },
	);
}

/** The daemon keeps one post per `clientMessageId`, so sending a message again must reuse its id. */
export function usePostToCrewRoom(jobId: string) {
	return useCrewAction(
		(client, post: { text: string; mentions?: readonly string[]; clientMessageId: string }) =>
			jobsOf(client).post(jobId, post.text, post.mentions, post.clientMessageId),
		["jobs", "room"],
		{ jobId: () => jobId },
	);
}

/** A message id for a form that keeps its text when a send fails: the same until the text or the member it is for changes. */
export function useDraftMessageId(text: string, memberId = ""): string {
	const draft = `${memberId}\n${text}`;
	const [held, setHeld] = useState(() => ({ draft, id: crypto.randomUUID() }));
	if (held.draft === draft) return held.id;
	const next = { draft, id: crypto.randomUUID() };
	setHeld(next);
	return next.id;
}

export function useCancelCrewJob() {
	return useCrewAction((client, input: { jobId: string; reason?: string }) => {
		const jobs = jobsOf(client);
		if (!jobs.cancel) throw new AoError("CREW_JOBS_NOT_SERVED", "This crew engine does not cancel jobs");
		return jobs.cancel(input.jobId, input.reason);
	}, ["jobs", "room", "status"], { jobId: jobIdOf });
}

export function usePauseCrewJob() {
	return useCrewAction((client, jobId: string) => {
		const jobs = jobsOf(client);
		if (!jobs.pauseJob) throw new AoError("CREW_JOBS_NOT_SERVED", "This crew engine does not pause jobs");
		return jobs.pauseJob(jobId);
		// A pause that could not stop every member still paused the job.
	}, ["jobs", "room", "status"], { jobId: (jobId) => jobId, refreshOnError: true });
}

export function useResumeCrewJob() {
	return useCrewAction((client, jobId: string) => {
		const jobs = jobsOf(client);
		if (!jobs.resumeJob) throw new AoError("CREW_JOBS_NOT_SERVED", "This crew engine does not resume jobs");
		return jobs.resumeJob(jobId);
	}, ["jobs", "room", "status"], { jobId: (jobId) => jobId });
}

/** Restarts members whose agent stopped, each apart, so one failure leaves the others running. */
export function useResumeCrewSeats() {
	const queryClient = useQueryClient();
	const [resumingSessionIds, setResuming] = useState<ReadonlySet<string>>(() => new Set());
	const [resumeError, setResumeError] = useState<string>();
	const resumeSeats = useCallback(async (sessionIds: readonly string[]) => {
		const targets = [...new Set(sessionIds.filter(Boolean))];
		if (targets.length === 0) return;
		setResumeError(undefined);
		setResuming((current) => new Set([...current, ...targets]));
		try {
			const results = await Promise.allSettled(targets.map((sessionId) => resumeAgentOnOpen(sessionId)));
			const projectIds = new Set(targets.map((id) => crewProjectsWith(queryClient, (job) => job.seats.some((seat) => seat.sessionId === id))[0]));
			await Promise.all([
				...[...projectIds].flatMap((projectId) => [reread(queryClient, "jobs", projectId), reread(queryClient, "status", projectId)]),
				queryClient.invalidateQueries({ queryKey: workspaceQueryKey }),
			]);
			const failed = results.find((result) => result.status === "rejected");
			if (failed) setResumeError(apiErrorMessage(failed.reason));
		} finally {
			setResuming((current) => new Set([...current].filter((id) => !targets.includes(id))));
		}
	}, [queryClient]);
	const clearResumeError = useCallback(() => setResumeError(undefined), []);
	return { resumeSeats, resumingSessionIds, resumeError, clearResumeError };
}

export function useCallCrewMember() {
	return useCrewAction((client, input: { jobId: string; memberId: string; reason?: string }) => {
		const jobs = jobsOf(client);
		if (!jobs.callMember) throw new AoError("CREW_JOBS_NOT_SERVED", "This crew engine does not call members");
		return jobs.callMember(input.jobId, input.memberId, input.reason);
	}, ["jobs", "room", "status"], { jobId: jobIdOf });
}

export function useCrewHandoff() {
	return useCrewAction((client, input: { jobId: string; toMemberId: string; note?: string }) => {
		const jobs = jobsOf(client);
		if (!jobs.handoff) throw new AoError("CREW_JOBS_NOT_SERVED", "This crew engine does not hand off the pen");
		return jobs.handoff(input.jobId, input.toMemberId, input.note);
	}, ["jobs", "room", "status"], { jobId: jobIdOf });
}

/** Resolves the live WorkspaceSession for a crew seat when its sessionId is present in workspace data. */
export function useSeatSession(
	seat: Pick<CrewSeat, "sessionId"> | undefined,
	projectId?: string,
): WorkspaceSession | undefined {
	const sessionId = seat?.sessionId;
	const select = useCallback(
		(workspaces: WorkspaceSummary[]) => {
			if (!sessionId) return undefined;
			if (projectId) {
				const found = workspaces.find((w) => w.id === projectId)?.sessions.find((s) => s.id === sessionId);
				if (found) return found;
			}
			for (const ws of workspaces) {
				const found = ws.sessions.find((s) => s.id === sessionId);
				if (found) return found;
			}
			return undefined;
		},
		[sessionId, projectId],
	);
	return useQuery({ ...workspaceQueryOptions, enabled: Boolean(sessionId), select }).data;
}

export function useCrewRecords(projectId: string, filter?: { kind?: "decision" | "change" | "feature"; status?: string }, enabled = true) {
	const client = useCrewClient();
	const records = enabled ? client.records : undefined;
	return useQuery({
		queryKey: [...crewKey("records", projectId), filter?.kind ?? "all", filter?.status ?? "all"] as const,
		queryFn: records ? () => records.listRecords(projectId, filter) : skipToken,
	});
}

export function useExportCrewRecords(projectId: string) {
	return useCrewAction((client) => {
		if (!client.records) throw new AoError("CREW_RECORDS_NOT_SERVED", "This crew engine does not export records");
		return client.records.exportRecords(projectId);
	}, []);
}

function profileOf(client: CrewClient): CrewProfileClient {
	if (!client.profile) throw new AoError("CREW_PROFILE_NOT_SERVED", "This crew engine does not serve crew profiles");
	return client.profile;
}

function memoryOf(client: CrewClient): CrewMemoryClient {
	if (!client.memory) throw new AoError("CREW_MEMORY_NOT_SERVED", "This crew engine does not serve crew memory");
	return client.memory;
}

export function useCrewProfile(projectId: string, enabled = true) {
	const client = useCrewClient();
	const profile = enabled ? client.profile : undefined;
	return useQuery({
		queryKey: crewKey("profile", projectId),
		queryFn: profile ? () => profile.getProfile(projectId) : skipToken,
	});
}

export function useSaveCrewProfile(projectId: string) {
	return useCrewAction(
		(client, input: { instructions: string; context: CrewContextItemInput[] }) => profileOf(client).saveProfile(projectId, input),
		[],
		{
			onSuccess: async (queryClient, saved) => {
				queryClient.setQueryData(crewKey("profile", projectId), saved);
			},
		},
	);
}

export function useCopyCrew(projectId: string) {
	return useCrewAction(
		(client, input: { fromProjectId: string; parts: CrewCopyPart[] }) => profileOf(client).copyCrew(projectId, input),
		["members", "profile", "status"],
		{
			onSuccess: async (queryClient, result) => {
				queryClient.setQueryData(crewKey("members", projectId), result.members);
				queryClient.setQueryData(crewKey("profile", projectId), result.profile);
			},
		},
	);
}

export function useCrewMemory(projectId: string, includeArchived = false, enabled = true) {
	const client = useCrewClient();
	const memory = enabled ? client.memory : undefined;
	return useQuery({
		queryKey: [...crewKey("memory", projectId), includeArchived ? "all" : "active"] as const,
		queryFn: memory ? () => memory.listMemory(projectId, includeArchived) : skipToken,
	});
}

export function useCreateCrewMemory(projectId: string) {
	return useCrewAction(
		(client, input: { text: string; sourceRecordId?: string; jobId?: string; pinned?: boolean }) => memoryOf(client).createMemory(projectId, input),
		["memory"],
	);
}

export function useUpdateCrewMemory(projectId: string) {
	return useCrewAction(
		(client, input: { noteId: string; text?: string; pinned?: boolean; archived?: boolean }) =>
			memoryOf(client).updateMemory(projectId, input.noteId, {
				...(input.text !== undefined ? { text: input.text } : {}),
				...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
				...(input.archived !== undefined ? { archived: input.archived } : {}),
			}),
		["memory"],
	);
}

export function useDeleteCrewMemory(projectId: string) {
	return useCrewAction((client, noteId: string) => memoryOf(client).deleteMemory(projectId, noteId), ["memory"]);
}

/** A change to the crew answers with the crew as stored, so only the project's status is read again. */
function crewChanged(projectId: string) {
	return (queryClient: QueryClient, saved: CrewMember[]) => {
		queryClient.setQueryData(crewKey("members", projectId), saved);
		// A seat shows its member's saved model until its agent reports one.
		return Promise.all((["status", "jobs"] as const).map((part) => queryClient.invalidateQueries({ queryKey: crewKey(part, projectId) })));
	};
}

export function useSaveCrewMembers(projectId: string) {
	return useCrewAction((client, members: CrewMember[]) => client.saveMembers(projectId, members), [], { onSuccess: crewChanged(projectId) });
}

export function useImportCrewMember(projectId: string) {
	return useCrewAction((client, file: { path: string; look: string }) => client.importMember(projectId, file.path, file.look), [], { onSuccess: crewChanged(projectId) });
}

/**
 * Whether the project can have a crew (crewAvailable), read from the local
 * project list alone (crews are local only); re-renders only when the answer
 * flips, and is undefined while the list loads.
 */
function useCrewProjectLive(projectId: string, enabled = true): boolean | undefined {
	const select = useCallback((workspaces: WorkspaceSummary[]) => crewAvailable(workspaces.find((workspace) => workspace.id === projectId)), [projectId]);
	return useQuery({ ...workspaceQueryOptions, enabled, select }).data;
}

/** Whether the project's settings have a Crew section; undefined while the project list loads. */
export const useCrewAvailable: typeof useCrewProjectLive = whenCrew(useCrewProjectLive, () => false);

function useCrewJobsAvailableLive(projectId: string, enabled = true): boolean | undefined {
	const runsJobs = useCrewClient().jobs !== undefined;
	const available = useCrewProjectLive(projectId, enabled && runsJobs);
	return runsJobs ? available : false;
}

/** Whether the project's crew jobs and their rooms show here: its engine runs them. Undefined while the project list loads. */
export const useCrewJobsAvailable: typeof useCrewJobsAvailableLive = whenCrew(useCrewJobsAvailableLive, () => false);
