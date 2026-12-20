// Fork addition (Shell). Shared React hooks for reading the unified Needs you
// queue across workspaces and crew jobs.

import { useQueries, type QueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { crewQueryRoot } from "../../hooks/useCrew";
import { plansListKey, usePlans } from "../../hooks/usePlans";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import type { CrewJob, CrewMember } from "../../types/crew";
import type { WorkspaceSummary } from "../../types/workspace";
import { useCrewClient } from "../crew/crew-client";
import { crewAvailable } from "../crew/crew-scope";
import { plansEnabled } from "../plans/plans-flag";
import type { PlanSummary } from "../plans/plans-types";
import { refetchWhenOlderThan } from "../refetch-when-older-than";
import { selectNeedsYou, type NeedsYouItem } from "./needs-you";

const CREW_JOBS_POLL_MS = 1_500;
const CREW_JOBS_LIVE_SAFETY_POLL_MS = 30_000;
const EMPTY_PLANS: readonly PlanSummary[] = [];

export function readCachedFailedGatePlans(queryClient: QueryClient): readonly PlanSummary[] {
	const cached = queryClient.getQueryData<PlanSummary[]>(plansListKey(undefined, false, "ao"));
	if (!cached || cached.length === 0) return EMPTY_PLANS;
	return cached.filter((plan) => plan.hasFailedGate === true);
}

export function crewJobsQueryKey(projectId: string) {
	return [...crewQueryRoot, "jobs", projectId] as const;
}

export function readCachedCrewJobsByProject(
	queryClient: QueryClient,
	workspaces: readonly WorkspaceSummary[],
): Record<string, readonly CrewJob[]> {
	const map: Record<string, readonly CrewJob[]> = {};
	for (const workspace of workspaces) {
		if (!crewAvailable(workspace)) continue;
		const cached = queryClient.getQueryData<readonly CrewJob[]>(crewJobsQueryKey(workspace.id));
		if (cached && cached.length > 0) map[workspace.id] = cached;
	}
	return map;
}

export function useCrewJobsByProject(
	workspaces: readonly WorkspaceSummary[],
): Readonly<Record<string, readonly CrewJob[]>> {
	const crewClient = useCrewClient();
	const crewProjectIdsKey = crewClient.jobs
		? workspaces
				.filter(crewAvailable)
				.map((w) => w.id)
				.join("\0")
		: "";
	const crewProjectIds = useMemo(
		() => (crewProjectIdsKey ? crewProjectIdsKey.split("\0") : []),
		[crewProjectIdsKey],
	);
	const pollMs = crewClient.liveEvents ? CREW_JOBS_LIVE_SAFETY_POLL_MS : CREW_JOBS_POLL_MS;
	const combine = useCallback(
		(results: ReadonlyArray<{ data?: readonly CrewJob[] }>) => {
			const entries: Array<readonly [string, readonly CrewJob[]]> = [];
			crewProjectIds.forEach((id, idx) => {
				const data = results[idx]?.data;
				if (data) entries.push([id, data] as const);
			});
			return entries;
		},
		[crewProjectIds],
	);

	const entries = useQueries({
		queries: crewProjectIds.map((projectId) => ({
			queryKey: crewJobsQueryKey(projectId),
			queryFn: () => crewClient.jobs!.listJobs(projectId),
			refetchInterval: pollMs,
			staleTime: Number.POSITIVE_INFINITY,
			refetchOnMount: refetchWhenOlderThan(pollMs),
		})),
		combine,
	});

	return useMemo(() => {
		const map: Record<string, readonly CrewJob[]> = {};
		for (const [id, jobs] of entries) map[id] = jobs;
		return map;
	}, [entries]);
}

export function useCrewMembersByProject(
	workspaces: readonly WorkspaceSummary[],
	items: readonly NeedsYouItem[],
): Readonly<Record<string, readonly CrewMember[]>> {
	const crewClient = useCrewClient();
	const crewProjectIdsKey = useMemo(() => {
		const crewWorkspaceIds = new Set<string>();
		for (const workspace of workspaces) {
			if (crewAvailable(workspace)) crewWorkspaceIds.add(workspace.id);
		}
		const ids = new Set<string>();
		for (const item of items) {
			if ((item.jobId || (item.memberIds && item.memberIds.length > 0)) && crewWorkspaceIds.has(item.projectId)) {
				ids.add(item.projectId);
			}
		}
		return [...ids].sort().join("\0");
	}, [items, workspaces]);

	const crewProjectIds = useMemo(
		() => (crewProjectIdsKey ? crewProjectIdsKey.split("\0") : []),
		[crewProjectIdsKey],
	);

	const queries = useQueries({
		queries: crewProjectIds.map((projectId) => ({
			queryKey: [...crewQueryRoot, "members", projectId] as const,
			queryFn: () => crewClient.listMembers(projectId),
			staleTime: 30_000,
		})),
	});

	return useMemo(() => {
		const map: Record<string, readonly CrewMember[]> = {};
		crewProjectIds.forEach((projectId, index) => {
			const data = queries[index]?.data;
			if (data) map[projectId] = data;
		});
		return map;
	}, [queries, crewProjectIds]);
}

export function useNeedsYouForWorkspaces(workspaces: readonly WorkspaceSummary[]): {
	items: NeedsYouItem[];
	count: number;
	crewJobsByProject: Readonly<Record<string, readonly CrewJob[]>>;
} {
	const crewJobsByProject = useCrewJobsByProject(workspaces);
	const plansQuery = usePlans(undefined, {
		enabled: plansEnabled() && workspaces.length > 0,
		source: "ao",
	});
	const failedGatePlans = useMemo(
		() => (plansQuery.data ?? EMPTY_PLANS).filter((plan) => plan.hasFailedGate === true),
		[plansQuery.data],
	);
	const items = useMemo(
		() => selectNeedsYou(workspaces, crewJobsByProject, failedGatePlans),
		[workspaces, crewJobsByProject, failedGatePlans],
	);
	return { items, count: items.length, crewJobsByProject };
}

export function useNeedsYou(): {
	items: NeedsYouItem[];
	count: number;
	crewJobsByProject: Readonly<Record<string, readonly CrewJob[]>>;
} {
	const workspaces = useWorkspaceQuery().data ?? [];
	return useNeedsYouForWorkspaces(workspaces);
}
