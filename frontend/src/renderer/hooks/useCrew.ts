// Fork addition (Crew). Queries and actions for the Crew screens. They poll
// until the daemon has a live crew event to invalidate them with.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CrewMember } from "../types/crew";
import { type CrewClient, useCrewClient } from "../lib/crew/crew-client";
import { crewAvailable, type CrewPart, whenCrew } from "../lib/crew/crew-scope";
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
		staleTime: 5_000,
	});
}

/** The sidebar line's status for one project. */
export function useCrewStatus(projectId: string, enabled = true) {
	const client = useCrewClient();
	return useQuery({
		queryKey: crewKey("status", projectId),
		queryFn: async () => (await client.status([projectId]))[0],
		enabled,
		...polled(2_500),
	});
}

export function useCrewJobs(projectId: string, enabled = true) {
	const client = useCrewClient();
	return useQuery({
		queryKey: crewKey("jobs", projectId),
		queryFn: () => client.listJobs(projectId),
		enabled,
		...polled(1_500),
	});
}

/** The room keeps polling after the job is done: replies to the user's @mentions still arrive. */
export function useCrewRoom(jobId: string) {
	const client = useCrewClient();
	return useQuery({
		queryKey: crewKey("room", jobId),
		queryFn: () => client.getRoom(jobId),
		...polled(1_500),
	});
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

/** A crew action that refreshes only the reads it changes. */
function useCrewAction<Arg, Result>(run: (client: CrewClient, arg: Arg) => Promise<Result>, changes: readonly CrewRead[]) {
	const client = useCrewClient();
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (arg: Arg) => run(client, arg),
		onSuccess: () => Promise.all(changes.map((read) => queryClient.invalidateQueries({ queryKey: [...crewQueryRoot, read] }))),
	});
}

export function useCreateCrewJob(projectId: string) {
	return useCrewAction((client, text: string) => client.createJob(projectId, text), ["jobs", "status"]);
}

export function useApproveCrewPlan() {
	return useCrewAction((client, jobId: string) => client.approvePlan(jobId), ["jobs", "room", "status"]);
}

export function usePostToCrewRoom(jobId: string) {
	return useCrewAction((client, post: { text: string; mentions?: readonly string[] }) => client.post(jobId, post.text, post.mentions), ["jobs", "room"]);
}

export function useSaveCrewMembers(projectId: string) {
	const client = useCrewClient();
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (members: CrewMember[]) => client.saveMembers(projectId, members),
		// The save answers with the crew as stored, so only the status is read again.
		onSuccess: (saved) => {
			queryClient.setQueryData(crewKey("members", projectId), saved);
			return queryClient.invalidateQueries({ queryKey: [...crewQueryRoot, "status"] });
		},
	});
}

/**
 * Whether a part of the project's crew shows here (crewAvailable), read from
 * the local project list alone (crews are local only); re-renders only when
 * the answer flips, and is undefined while the list loads.
 */
function useCrewPartAvailable(projectId: string, part: CrewPart, enabled: boolean): boolean | undefined {
	return useQuery({
		...workspaceQueryOptions,
		enabled,
		select: (workspaces) => crewAvailable(workspaces.find((workspace) => workspace.id === projectId), part),
	}).data;
}

function useCrewAvailableLive(projectId: string, enabled = true): boolean | undefined {
	return useCrewPartAvailable(projectId, "jobs", enabled);
}

/** Whether the project can have a crew here (crewAvailable); undefined while the project list loads. */
export const useCrewAvailable: typeof useCrewAvailableLive = whenCrew("jobs", useCrewAvailableLive, () => false);

function useCrewSettingsAvailableLive(projectId: string, enabled = true): boolean | undefined {
	return useCrewPartAvailable(projectId, "settings", enabled);
}

/** Whether the project's settings have a Crew section; undefined while the project list loads. */
export const useCrewSettingsAvailable: typeof useCrewSettingsAvailableLive = whenCrew("settings", useCrewSettingsAvailableLive, () => false);
