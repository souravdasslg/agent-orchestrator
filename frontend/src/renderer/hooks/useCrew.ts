// Fork addition (Crew). Queries and actions for the Crew screens. They poll
// until the daemon has a live crew event to invalidate them with.
import { type QueryClient, type QueryObserverResult, queryOptions, skipToken, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { AoError } from "../../../../packages/shared/telemetry/ao-error";
import type { CrewMember, CrewRoomMessage } from "../types/crew";
import type { WorkspaceSummary } from "../types/workspace";
import { type CrewClient, type CrewJobsClient, useCrewClient } from "../lib/crew/crew-client";
import { crewAvailable, whenCrew } from "../lib/crew/crew-scope";
import { refetchWhenOlderThan } from "../lib/refetch-when-older-than";
import { workspaceQueryOptions } from "./useWorkspaceQuery";

export const crewQueryRoot = ["crew"] as const;

/** What each crew query reads; an action names the ones it changes. */
type CrewRead = "members" | "status" | "jobs" | "room" | "agent-files";

const crewKey = (read: CrewRead, id: string) => [...crewQueryRoot, read, id] as const;

/**
 * A polled read. The poll keeps it fresh, so it arms no stale timer between
 * polls (as the workspace query does); a screen that mounts later still
 * fetches data older than one poll.
 */
function polled(intervalMs: number) {
	return { refetchInterval: intervalMs, staleTime: Number.POSITIVE_INFINITY, refetchOnMount: refetchWhenOlderThan(intervalMs) };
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
	const jobs = useJobsClient(enabled);
	return useQuery({
		queryKey: crewKey("status", projectId),
		queryFn: jobs ? async () => (await jobs.status([projectId]))[0] : skipToken,
		...polled(2_500),
	});
}

export function useCrewJobs(projectId: string, enabled = true) {
	const jobs = useJobsClient(enabled);
	return useQuery({
		queryKey: crewKey("jobs", projectId),
		queryFn: jobs ? () => jobs.listJobs(projectId) : skipToken,
		...polled(1_500),
	});
}

function roomQuery(jobs: CrewJobsClient | undefined, jobId: string) {
	return queryOptions({ queryKey: crewKey("room", jobId), queryFn: jobs ? () => jobs.getRoom(jobId) : skipToken, ...polled(1_500) });
}

/** The room keeps polling after the job is done: replies to the user's @mentions still arrive. */
export function useCrewRoom(jobId: string) {
	return useQuery(roomQuery(useJobsClient(true), jobId));
}

/** Several jobs' rooms, in the order asked: each one's messages, or undefined until it has loaded. */
export function useCrewRooms(jobIds: readonly string[]): ReadonlyArray<CrewRoomMessage[] | undefined> {
	const jobs = useJobsClient(true);
	return useQueries({ queries: jobIds.map((jobId) => roomQuery(jobs, jobId)), combine: roomMessages });
}

const roomMessages = (results: ReadonlyArray<QueryObserverResult<CrewRoomMessage[]>>) => results.map((result) => result.data);

/** The helpers in the project's .claude/agents, read when the import list opens. */
export function useCrewAgentFiles(projectId: string, enabled: boolean) {
	const client = useCrewClient();
	return useQuery({
		queryKey: crewKey("agent-files", projectId),
		queryFn: () => client.listAgentFiles(projectId),
		enabled,
	});
}

/** A crew action that refreshes only the reads it changes, after its own onSuccess. */
function useCrewAction<Arg, Result>(
	run: (client: CrewClient, arg: Arg) => Promise<Result>,
	changes: readonly CrewRead[],
	onSuccess?: (queryClient: QueryClient, result: Result) => Promise<unknown>,
) {
	const client = useCrewClient();
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (arg: Arg) => run(client, arg),
		onSuccess: (result) => Promise.all([onSuccess?.(queryClient, result), ...changes.map((read) => queryClient.invalidateQueries({ queryKey: [...crewQueryRoot, read] }))]),
	});
}

/** Only screens that show jobs (useCrewJobsAvailable) act on them. */
function jobsOf(client: CrewClient): CrewJobsClient {
	if (!client.jobs) throw new AoError("CREW_JOBS_NOT_SERVED", "This crew engine runs no jobs");
	return client.jobs;
}

export function useCreateCrewJob(projectId: string) {
	return useCrewAction((client, text: string) => jobsOf(client).createJob(projectId, text), ["jobs", "status"]);
}

export function useApproveCrewPlan() {
	return useCrewAction((client, jobId: string) => jobsOf(client).approvePlan(jobId), ["jobs", "room", "status"]);
}

export function usePostToCrewRoom(jobId: string) {
	return useCrewAction((client, post: { text: string; mentions?: readonly string[] }) => jobsOf(client).post(jobId, post.text, post.mentions), ["jobs", "room"]);
}

/** A change to the crew answers with the crew as stored, so only the project's status is read again. */
function crewChanged(projectId: string) {
	return (queryClient: QueryClient, saved: CrewMember[]) => {
		queryClient.setQueryData(crewKey("members", projectId), saved);
		return queryClient.invalidateQueries({ queryKey: crewKey("status", projectId) });
	};
}

export function useSaveCrewMembers(projectId: string) {
	return useCrewAction((client, members: CrewMember[]) => client.saveMembers(projectId, members), [], crewChanged(projectId));
}

export function useImportCrewMember(projectId: string) {
	return useCrewAction((client, file: { path: string; look: string }) => client.importMember(projectId, file.path, file.look), [], crewChanged(projectId));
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
