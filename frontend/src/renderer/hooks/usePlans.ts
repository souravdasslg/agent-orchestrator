// Fork addition (Plans). TanStack Query hooks backed by PlansClient + live SSE
// invalidation (one EventSource while any plan view is mounted, 60s safety refetch).

import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { usePlansClient } from "../lib/plans/plans-client";
import { plansEnabled } from "../lib/plans/plans-flag";
import type { PlanDetail, PlanSummary } from "../lib/plans/plans-types";

export const PLANS_QUERY_ROOT = ["plans"] as const;
const SAFETY_REFETCH_MS = 60_000;

export function plansListKey(projectId?: string, older = false) {
	return [...PLANS_QUERY_ROOT, "list", projectId ?? "", older ? "older" : "active"] as const;
}

export function planDetailKey(planId: string) {
	return [...PLANS_QUERY_ROOT, "detail", planId] as const;
}

function usePlansLiveSubscription(enabled: boolean): void {
	const client = usePlansClient();
	const queryClient = useQueryClient();

	useEffect(() => {
		if (!enabled) return;
		return client.subscribe((ev) => {
			void queryClient.invalidateQueries({ queryKey: [...PLANS_QUERY_ROOT, "list"] });
			if (ev.planId) {
				void queryClient.invalidateQueries({ queryKey: planDetailKey(ev.planId) });
			} else {
				void queryClient.invalidateQueries({ queryKey: PLANS_QUERY_ROOT });
			}
		});
	}, [client, queryClient, enabled]);
}

export function usePlans(
	projectId?: string,
	opts?: { older?: boolean; enabled?: boolean },
) {
	const client = usePlansClient();
	const older = Boolean(opts?.older);
	const enabled = opts?.enabled ?? plansEnabled();

	usePlansLiveSubscription(enabled);

	return useQuery<PlanSummary[]>({
		queryKey: plansListKey(projectId, older),
		queryFn: () => client.list({ projectId, older }),
		enabled,
		refetchInterval: SAFETY_REFETCH_MS,
		staleTime: 10_000,
	});
}

export function usePlan(
	planId: string | undefined,
	opts?: { enabled?: boolean },
) {
	const client = usePlansClient();
	const enabled = Boolean(planId) && (opts?.enabled ?? plansEnabled());

	usePlansLiveSubscription(enabled);

	return useQuery<PlanDetail>({
		queryKey: planDetailKey(planId ?? ""),
		queryFn: () => client.get(planId ?? ""),
		enabled,
		refetchInterval: SAFETY_REFETCH_MS,
		staleTime: 10_000,
	});
}

export function useApproveCrewPlan() {
	const client = usePlansClient();
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async ({ jobId, projectId }: { jobId: string; projectId: string }) => {
			if (!client.approveCrewPlan) return;
			await client.approveCrewPlan(jobId, projectId);
		},
		onSuccess: (_data, vars) => {
			void queryClient.invalidateQueries({ queryKey: PLANS_QUERY_ROOT });
			void queryClient.invalidateQueries({ queryKey: ["crew", "jobs", vars.projectId] });
		},
	});
}
