// Fork addition (Crew). Queries and actions for the Crew screens. They poll
// until the daemon has a live crew event to invalidate ["crew"] with.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CrewMember } from "../types/crew";
import { useCrewClient } from "../lib/crew/crew-client";

export const crewQueryRoot = ["crew"] as const;

export function useCrewMembers(projectId: string, enabled = true) {
	const client = useCrewClient();
	return useQuery({
		queryKey: [...crewQueryRoot, "members", projectId],
		queryFn: () => client.listMembers(projectId),
		enabled,
		staleTime: 5_000,
	});
}

/** One batch read for every project row in the sidebar. */
export function useCrewStatus(projectIds: readonly string[], enabled = true) {
	const client = useCrewClient();
	const ids = [...projectIds].sort();
	return useQuery({
		queryKey: [...crewQueryRoot, "status", ids],
		queryFn: () => client.status(ids),
		enabled: enabled && ids.length > 0,
		select: (statuses) => new Map(statuses.map((status) => [status.projectId, status])),
		refetchInterval: 2_500,
		staleTime: 1_000,
	});
}

export function useCrewJobs(projectId: string, enabled = true) {
	const client = useCrewClient();
	return useQuery({
		queryKey: [...crewQueryRoot, "jobs", projectId],
		queryFn: () => client.listJobs(projectId),
		enabled,
		refetchInterval: 1_500,
		staleTime: 500,
	});
}

export function useCrewRoom(jobId: string | undefined) {
	const client = useCrewClient();
	return useQuery({
		queryKey: [...crewQueryRoot, "room", jobId ?? ""],
		queryFn: () => client.getRoom(jobId ?? ""),
		enabled: Boolean(jobId),
		refetchInterval: 1_500,
		staleTime: 500,
	});
}

function useCrewInvalidate() {
	const queryClient = useQueryClient();
	return () => queryClient.invalidateQueries({ queryKey: crewQueryRoot });
}

export function useCreateCrewJob(projectId: string) {
	const client = useCrewClient();
	const invalidate = useCrewInvalidate();
	return useMutation({
		mutationFn: (text: string) => client.createJob(projectId, text),
		onSuccess: invalidate,
	});
}

export function useApproveCrewPlan() {
	const client = useCrewClient();
	const invalidate = useCrewInvalidate();
	return useMutation({
		mutationFn: (jobId: string) => client.approvePlan(jobId),
		onSuccess: invalidate,
	});
}

export function usePostToCrewRoom(jobId: string) {
	const client = useCrewClient();
	const invalidate = useCrewInvalidate();
	return useMutation({
		mutationFn: (text: string) => client.post(jobId, text),
		onSuccess: invalidate,
	});
}

/** The helpers in the project's .claude/agents, read when the import list opens. */
export function useCrewAgentFiles(projectId: string, enabled: boolean) {
	const client = useCrewClient();
	return useQuery({
		queryKey: [...crewQueryRoot, "agent-files", projectId],
		queryFn: () => client.listAgentFiles(projectId),
		enabled,
	});
}

export function useSaveCrewMembers(projectId: string) {
	const client = useCrewClient();
	const invalidate = useCrewInvalidate();
	return useMutation({
		mutationFn: (members: CrewMember[]) => client.saveMembers(projectId, members),
		onSuccess: invalidate,
	});
}
