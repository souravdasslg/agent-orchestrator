// Fork addition (Crew). Queries and actions for the Crew screens. They poll
// until the daemon has a live crew event to invalidate them with.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CrewMember } from "../types/crew";
import { type CrewClient, useCrewClient } from "../lib/crew/crew-client";
import { crewAvailable, crewSettingsAvailable, whenCrewSettings, whenCrewUi } from "../lib/crew/crew-scope";
import { refetchWhenOlderThan } from "../lib/refetch-when-older-than";
import { useWorkspaceQuery } from "./useWorkspaceQuery";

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
	return useCrewAction((client, members: CrewMember[]) => client.saveMembers(projectId, members), ["members", "status"]);
}

function useCrewAvailableLive(projectId: string, enabled = true): boolean | undefined {
	const workspaces = useWorkspaceQuery({ enabled }).data;
	return workspaces ? crewAvailable(workspaces.find((workspace) => workspace.id === projectId)) : undefined;
}

/** Whether the project can have a crew here (crewAvailable), from the app's project list; undefined while it loads. */
export const useCrewAvailable: typeof useCrewAvailableLive = whenCrewUi(useCrewAvailableLive, () => false);

function useCrewSettingsAvailableLive(projectId: string, enabled = true): boolean | undefined {
	const workspaces = useWorkspaceQuery({ enabled }).data;
	return workspaces ? crewSettingsAvailable(workspaces.find((workspace) => workspace.id === projectId)) : undefined;
}

/** Whether the project's settings have a Crew section (crewSettingsAvailable); undefined while the project list loads. */
export const useCrewSettingsAvailable: typeof useCrewSettingsAvailableLive = whenCrewSettings(useCrewSettingsAvailableLive, () => false);
